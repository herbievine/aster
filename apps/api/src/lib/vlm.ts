import type { ParsedItem, ParsedReceipt } from "./receipt.js";

/**
 * Reading a receipt with a vision model, on Cloudflare Workers AI.
 *
 * The model does the perception — it sees the layout, so column order, wrapped
 * labels and a sideways photo stop being anyone's problem. What it must not be
 * trusted with is arithmetic: a language model asked for a total will happily
 * compute one from a digit it misread, and the result is internally consistent
 * and wrong. Measured on a real Etterbeek receipt, Llama 3.2 11B "reconciled"
 * 13 of 13 lines while getting 8 of them wrong.
 *
 * So the split is deliberate: the model is asked only to transcribe, every
 * number it returns is cross-checked here, and nothing it says about a price
 * per kilo is ever stored — see `suspicion` and the note on `unitPrice`.
 */

const MODEL = "@cf/qwen/qwen3.8-27b";

/**
 * Qwen 3.8 reasons before answering, and on a dense receipt that thinking is
 * most of the cost and nearly all of the latency. Measured at 20-110 seconds,
 * so the ceiling is generous — a slow read still beats making you type in
 * thirteen lines by hand.
 */
const TIMEOUT_MS = 120_000;

/**
 * Workers AI intermittently answers a perfectly good request with
 * `500 {"code":6001,"message":"Server Error"}`. Observed once in roughly a
 * dozen identical calls, with the same payload succeeding immediately after.
 *
 * Retried rather than surfaced, because the alternative is telling someone who
 * just waited twenty seconds that their receipt was refused, when trying again
 * would have worked. Only 5xx and network failures are retried — a 4xx is a
 * real answer and repeating it would just cost another twenty seconds.
 */
const ATTEMPTS = 3;
const BACKOFF_MS = [1_000, 3_000];

/** Total budget across attempts, so a bad run cannot hang the request forever. */
const DEADLINE_MS = 240_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Enough for the reasoning plus a long receipt. Too low truncates mid-JSON. */
const MAX_TOKENS = 6000;

/**
 * Ask for transcription, never calculation.
 *
 * Naming the actual column headings ("Prijs", "Totaal", "LG") is what stops the
 * model reading a deposit column as the price. Naming the unit rule explicitly
 * roughly halved the reasoning tokens, because it no longer deliberates over
 * every line about what a quantity means.
 */
const PROMPT = [
  "This is a supermarket receipt. Extract every purchased product line.",
  "Reply with ONLY compact JSON:",
  '{"vendor":"","date":"YYYY-MM-DD","goodsTotal":0.0,',
  '"items":[{"label":"","qty":0.0,"unit":"kg|L|unit","unitPrice":0.0,"lineTotal":0.0}]}',
  "unitPrice is the price-per-unit column (Prijs); lineTotal is the line total column (Totaal).",
  "goodsTotal is the total for the goods only (Goederen, or the sub-total), NOT the amount",
  "paid (Te betalen, Total), which can include a bottle deposit that is not a product line.",
  "Ignore the deposit column (LG) and all payment, tax and total rows.",
  "unit is kg when the quantity is a weight in kilograms, L for litres, otherwise unit.",
  "Transcribe digits exactly as printed. Do NOT calculate any value: if a number is not",
  "printed on the receipt, do not invent it. Use a dot as the decimal separator.",
].join("\n");

export class VlmError extends Error {}

/** Whether this scanner is usable at all. */
export function vlmConfigured(): boolean {
  return Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_AI_TOKEN);
}

interface ModelItem {
  label?: string;
  qty?: number;
  unit?: string;
  unitPrice?: number;
  lineTotal?: number;
}

/** Euros as the model writes them ("11.41") to whole cents. */
function cents(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value).replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/**
 * Why a line might be wrong, or null when nothing looks off.
 *
 * These are the checks a language model cannot talk its way past, because they
 * compare its output against arithmetic rather than against itself.
 */
function suspicion(item: ModelItem, quantity: number, lineTotal: number): string | null {
  // The one error this model actually makes. You do not buy 0.508 of a
  // countable thing, so a fractional quantity called "unit" is a weight whose
  // unit was dropped — which would price a kilo of mince as a single item.
  if (item.unit === "unit" && Math.abs(quantity - Math.round(quantity)) > 1e-6) {
    return "fractional quantity marked as a count — is this kg or L?";
  }
  // Quantity times the printed unit price should be the printed line total.
  // Weak on its own (a model that computes one from the other always passes)
  // but it does catch a misread digit in either number.
  const unitPrice = cents(item.unitPrice);
  if (unitPrice !== null && unitPrice > 0 && quantity > 0) {
    const expected = quantity * unitPrice;
    // A cent of slack plus a little proportional room: the printed total is a
    // rounded product, so 0.415 x 3.82 prints as 1.59, not 1.5853.
    if (Math.abs(expected - lineTotal) > Math.max(1, lineTotal * 0.01)) {
      return "quantity x unit price does not match the line total";
    }
  }
  return null;
}

/** One line as proposed, with any doubt attached. */
export interface ScannedLine extends ParsedItem {
  /** Non-null when a check failed; the review screen highlights these. */
  suspect: string | null;
}

export interface VlmScan extends Omit<ParsedReceipt, "items"> {
  items: ScannedLine[];
  /** Receipt-level problems worth showing above the lines. */
  warnings: string[];
}

/**
 * Read a receipt photo.
 *
 * `imageBase64` is bare base64, no data-URL prefix — this adds the prefix the
 * chat API wants rather than making every caller remember to.
 */
export async function scanWithVlm(imageBase64: string): Promise<VlmScan> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_AI_TOKEN;
  if (!account || !token) throw new VlmError("Receipt scanning is not configured on this server.");

  const payload = JSON.stringify({
    messages: [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
          { type: "text", text: PROMPT },
        ],
      },
    ],
    max_tokens: MAX_TOKENS,
    // Nothing here benefits from variety; the same receipt should read the same
    // way twice.
    temperature: 0,
  });

  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${MODEL}`;
  const startedAt = Date.now();
  let res: Response | null = null;

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) {
      // Out of budget: stop rather than start an attempt that cannot finish.
      if (Date.now() - startedAt > DEADLINE_MS) break;
      await sleep(BACKOFF_MS[attempt - 1] ?? 3_000);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      res = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: payload,
      });
    } catch (err) {
      res = null;
      const timedOut = err instanceof Error && err.name === "AbortError";
      console.error(`workers-ai attempt ${attempt + 1} ${timedOut ? "timed out" : "failed"}`);
      continue;
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) break;

    const body = await res.text();
    console.error(`workers-ai ${res.status} (attempt ${attempt + 1}): ${body.slice(0, 300)}`);
    // 4xx is a real answer about this request; repeating it changes nothing.
    if (res.status < 500) {
      if (res.status === 429) {
        throw new VlmError("Out of daily scanning allowance. Enter this one by hand.");
      }
      throw new VlmError("The receipt reader refused the request.");
    }
    res = null;
  }

  if (!res) {
    throw new VlmError("The receipt reader is having a moment. Try again, or enter it by hand.");
  }

  // Chat-shaped response: the text is on choices[0].message.content, not on the
  // flat `response` field that the older Workers AI models use.
  const body = (await res.json()) as {
    result?: {
      choices?: { message?: { content?: string } }[];
      response?: string;
      usage?: { neurons?: number };
    };
  };
  const text = body.result?.choices?.[0]?.message?.content ?? body.result?.response ?? "";
  if (body.result?.usage?.neurons) {
    console.log(`workers-ai scan: ${body.result.usage.neurons.toFixed(0)} neurons`);
  }

  // The model is asked for bare JSON but will occasionally wrap it in prose or
  // a code fence, so the outermost braces are what gets parsed.
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new VlmError("Could not read that receipt. Try a sharper photo.");
  let parsed: { vendor?: string; date?: string; goodsTotal?: number; items?: ModelItem[] };
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    throw new VlmError("Could not read that receipt. Try a sharper photo.");
  }

  const items: ScannedLine[] = [];
  for (const item of parsed.items ?? []) {
    const label = (item.label ?? "").trim();
    const quantity = Number(item.qty);
    const lineTotal = cents(item.lineTotal);
    // A line with no name, no quantity or no money is not a line. Dropped
    // rather than shown, because there is nothing on it to correct.
    if (!label || !Number.isFinite(quantity) || quantity <= 0) continue;
    if (lineTotal === null || lineTotal <= 0) continue;
    items.push({
      rawLabel: label.toUpperCase(),
      quantity,
      unit: item.unit === "kg" || item.unit === "L" ? item.unit : "unit",
      lineTotal,
      suspect: suspicion(item, quantity, lineTotal),
    });
  }

  const warnings: string[] = [];
  const sum = items.reduce((s, i) => s + i.lineTotal, 0);
  const printed = cents(parsed.goodsTotal);
  /**
   * The one check the model cannot satisfy by being self-consistent: the lines
   * have to add up to a total printed elsewhere on the receipt. It has to have
   * read that number correctly *and* every line correctly for this to pass.
   *
   * A receipt with a bottle deposit legitimately differs — the deposit is not a
   * line — so this is a warning to look at, never a refusal.
   */
  if (printed !== null && Math.abs(printed - sum) > 1) {
    warnings.push(
      `The receipt says ${(printed / 100).toFixed(2)} but these lines add up to ${(sum / 100).toFixed(2)}.`,
    );
  }
  const suspects = items.filter((i) => i.suspect).length;
  if (suspects > 0) {
    warnings.push(`${suspects} line${suspects === 1 ? "" : "s"} need a check before saving.`);
  }

  return {
    vendorName: parsed.vendor?.trim() || null,
    purchasedAt: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date ?? "") ? (parsed.date as string) : null,
    total: printed,
    items,
    // The model reads the page rather than rebuilding rows, so there is no
    // intermediate text to show. The photo is the original.
    rows: [],
    warnings,
  };
}
