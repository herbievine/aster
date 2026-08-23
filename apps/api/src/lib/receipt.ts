import { parseCents } from "./units.js";

/**
 * Turning a photographed till roll into line items.
 *
 * Google Vision does OCR, not comprehension: it returns words and where they
 * sat on the page. Everything below is the deterministic half — straighten the
 * page, rebuild the rows, then work out which number on each row is the money.
 * It is wrong often enough that nothing here writes to the database directly; a
 * parse is a *proposal* that the review screen makes you confirm. That is why
 * every function returns its best guess rather than throwing: a half-read
 * receipt you can correct beats an error you can only retry.
 */

/** One word as Vision reports it, reduced to what row-building needs. */
interface Word {
  text: string;
  /** Centre of the word, in page pixels. */
  x: number;
  y: number;
  /** Along-baseline length and across-baseline height, after straightening. */
  height: number;
}

interface VisionVertex {
  x?: number;
  y?: number;
}
interface VisionAnnotation {
  description: string;
  boundingPoly?: { vertices?: VisionVertex[] };
}

/**
 * Rebuild text rows from Vision's word boxes.
 *
 * Two things make this more than a sort.
 *
 * First, Vision's own `fullTextAnnotation.text` is not usable: it reads in
 * paragraph order, which on a multi-column till roll interleaves labels and
 * prices unpredictably. Grouping by position keeps each printed row intact,
 * which is the only thing that ties a price to its item.
 *
 * Second, **the photo is rarely upright**. A receipt is long and thin, so it
 * gets photographed sideways as often as not. Vision reads rotated text fine
 * and reports the boxes in image coordinates, which means "same row" is not
 * "same y" — it is "same position along whatever axis the text actually runs
 * across". So the page is straightened first, using the text's own baseline
 * direction, and everything after that can assume rows are horizontal.
 */
export function rowsFromVision(annotations: VisionAnnotation[]): string[] {
  // Index 0 is the whole block of text; the words start at 1.
  const raw = annotations.slice(1).flatMap((a) => {
    const v = a.boundingPoly?.vertices ?? [];
    if (v.length < 4) return [];
    return [{ text: a.description, v: v.map((p) => ({ x: p.x ?? 0, y: p.y ?? 0 })) }];
  });
  if (raw.length === 0) return [];

  /**
   * Which way the text runs, as a single angle.
   *
   * Vision lists a word's vertices clockwise from the top-left *of the word*,
   * so v0 to v1 is its baseline whatever the page rotation. Averaged as
   * vectors rather than as angles, because angles wrap at pi and averaging
   * 179 with -179 gives 0 — the one direction the text certainly is not.
   */
  let sx = 0;
  let sy = 0;
  for (const w of raw) {
    const dx = w.v[1].x - w.v[0].x;
    const dy = w.v[1].y - w.v[0].y;
    const len = Math.hypot(dx, dy);
    // Long words carry more angular information than short ones, and weighting
    // by length is what stops a single "1" deciding the page orientation.
    if (len > 0) {
      sx += dx;
      sy += dy;
    }
  }
  const angle = Math.atan2(sy, sx);
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);

  const words: Word[] = raw.map((w) => {
    const cx = w.v.reduce((s, p) => s + p.x, 0) / w.v.length;
    const cy = w.v.reduce((s, p) => s + p.y, 0) / w.v.length;
    // Height measured across the baseline (v1 to v2), so it stays the type size
    // no matter how the page is turned.
    const height = Math.max(1, Math.hypot(w.v[2].x - w.v[1].x, w.v[2].y - w.v[1].y));
    return {
      text: w.text,
      x: cx * cos - cy * sin,
      y: cx * sin + cy * cos,
      height,
    };
  });

  // Tolerance scales with the type size, so the same code handles a close-up
  // and a photo of a long receipt taken from further back. The median resists
  // the occasional giant "TOTAL" or OCR artefact skewing a mean.
  const heights = words.map((w) => w.height).sort((a, b) => a - b);
  const tolerance = heights[Math.floor(heights.length / 2)] * 0.6;

  words.sort((a, b) => a.y - b.y);
  const rows: Word[][] = [];
  for (const w of words) {
    const row = rows[rows.length - 1];
    // Compared against the row's first word rather than a running average: a
    // slightly skewed photo drifts, and an average lets that drift accumulate
    // until two printed rows silently merge into one.
    if (row && Math.abs(w.y - row[0].y) <= tolerance) row.push(w);
    else rows.push([w]);
  }

  return rows.map((row) =>
    row
      .sort((a, b) => a.x - b.x)
      .map((w) => w.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

/**
 * Rows that are receipt furniture rather than things you bought.
 *
 * French and Dutch, because Brussels tills print either or both, and a Belgian
 * receipt's payment block ("Te betalen", "Leeggoed", "Bancontact") looks
 * nothing like a French one's. Matched as whole words so a product with
 * "carte" in its name is not silently dropped.
 */
const NOISE = new RegExp(
  `\\b(?:${[
    // French
    "sous[- ]?total",
    "total",
    "tva",
    "montant",
    "carte",
    "cb",
    "esp[eè]ces",
    "rendu",
    "monnaie",
    "r[eè]glement",
    "paiement",
    "bancaire",
    "ticket",
    "merci",
    "au revoir",
    "siret",
    "caisse",
    "caissier",
    "vendeur",
    "client",
    "fid[eé]lit[eé]",
    "remise",
    "avantage",
    "[eé]conomie",
    "dont",
    "arrondi",
    "nombre d.articles",
    "bon d.achat",
    "cumul",
    "points?",
    // Dutch / Belgian
    "te betalen",
    "afgerond",
    "betaling",
    "bancontact",
    "maestro",
    "leeggoed",
    "goederen",
    "kassa",
    "datum",
    "geholpen door",
    "aant",
    "om?schrijving",
    "prijs",
    "totaal",
    "bedrag",
    "contant",
    "terug",
    "btw",
    "kaart",
    "bedankt",
    "tot ziens",
    // Both
    "tel",
    "adres(?:se)?",
    "horaires",
    "monday|tuesday|wednesday|thursday|friday|saturday|sunday",
  ].join("|")})\\b`,
  "i",
);

/** Every money-shaped token on a row: "8,09", "11.41", "0,00". */
const MONEY = /-?\d+[.,]\d{2}(?![.,\d])/g;

/**
 * A quantity printed at the start of a row, which is how a Belgian till lays
 * out every line: "0,415 kg Raisin Noir", "2 Yaourt Entier".
 *
 * Must be followed by a letter, so the "1,63" of a price column is never
 * mistaken for a leading count.
 */
const LEADING_QTY = /^(\d+(?:[.,]\d+)?)\s*(kg|g|gr|l|ml|cl|dl|st|pc|x)?\s+(?=[^\d])/i;

/**
 * A pack size inside a label: "RIZ LONG 1KG", "HUILE OLIVE 75CL".
 *
 * Only consulted when the row has no leading quantity. A French till prints the
 * size as part of the name and nothing else, so reading it is the only way that
 * line yields a price per kilo rather than a price per vaguely-sized packet.
 */
const PACK_SIZE = /(\d+[.,]?\d*)\s*(kg|g|gr|l|ml|cl|dl)\b/i;

/** A counted line printed inline, French-style: "3 x 1,50". */
const COUNTED = /(?:^|\s)(\d{1,3})\s*(?:x|\*)\s*(\d+[.,]\d{2})/i;

/**
 * A weight printed on its own row, under the item it belongs to:
 *
 *     PLT BLC FILET              8,09
 *     0,900 kg x 8,99 EUR/kg
 *
 * This is how a French till prints anything sold by weight. Read only as a
 * whole row — anchored at both ends — so a product whose *name* contains a
 * weight ("RIZ LONG 1KG") is never mistaken for one.
 */
const WEIGHT_ROW =
  /^(\d+[.,]?\d*)\s*(kg|g|gr|l|ml|cl|dl)\s*(?:x|\*)\s*(\d+[.,]\d{2})\s*(?:€|EUR)?\s*\/?\s*(?:kg|g|l|ml|cl|dl)?$/i;

/** A date in any of the forms these tills print. */
const DATE = /(\d{2})[/.-](\d{2})[/.-](\d{2,4})/;

export interface ParsedItem {
  rawLabel: string;
  quantity: number;
  /** As printed where the receipt says so, else "unit" — see `parseReceipt`. */
  unit: string;
  /** Cents. */
  lineTotal: number;
}

export interface ParsedReceipt {
  vendorName: string | null;
  /** YYYY-MM-DD, or null when no date could be read. */
  purchasedAt: string | null;
  /** Printed goods total in cents, for checking the lines add up. */
  total: number | null;
  items: ParsedItem[];
  /** Every rebuilt row, kept so the review screen can show the original. */
  rows: string[];
}

/**
 * Which number on a row is the money you paid.
 *
 * The naive rule — "the last price on the line" — is wrong on any receipt with
 * more than one numeric column, and Belgian tills print three: unit price,
 * line total, and a deposit (`LG`, for returnable glass) that is `0,00` on
 * almost every line. Taking the last one there means every line comes back as
 * costing nothing, and gets rejected.
 *
 * So the total is identified by arithmetic instead: on a priced row, one of the
 * numbers is the quantity times another. That relationship holds regardless of
 * what order the columns are in or what else is printed alongside, which is why
 * it beats reading positions off the page.
 *
 * Falls back to the last price when there is no quantity to multiply by, which
 * is the single-column French case.
 */
function totalFrom(amounts: number[], quantity: number): number | null {
  if (amounts.length === 0) return null;
  if (amounts.length > 1) {
    for (const unitPrice of amounts) {
      for (const candidate of amounts) {
        if (candidate <= 0) continue;
        // A cent of slack, plus a little proportional room: the printed total
        // is the rounded product, and 0,415 x 3,82 is 1,5853 on the receipt's
        // own arithmetic but 1,59 in the column.
        const tolerance = Math.max(1, Math.round(candidate * 0.01));
        if (Math.abs(quantity * unitPrice - candidate) <= tolerance) return candidate;
      }
    }
  }
  // Nothing reconciled. The last positive amount is the best remaining guess,
  // and the review screen is what catches it when it is wrong.
  const positive = amounts.filter((a) => a > 0);
  return positive.length ? positive[positive.length - 1] : null;
}

/**
 * Read rebuilt rows as a receipt.
 *
 * Deliberately permissive: a row that yields a label and a price becomes an
 * item even if nothing else about it parsed. The review screen is the filter,
 * so the cost of a spurious line is one tap, while the cost of a dropped line
 * is a price you never learn you are missing.
 */
export function parseReceipt(rows: string[]): ParsedReceipt {
  const items: ParsedItem[] = [];
  let total: number | null = null;
  let goodsTotal: number | null = null;
  let purchasedAt: string | null = null;
  /** A label whose numbers were printed on the row below it. */
  let pending: { label: string; quantity: number; unit: string } | null = null;

  for (const row of rows) {
    if (purchasedAt === null) {
      const d = row.match(DATE);
      if (d) {
        const [, dd, mm, yyRaw] = d;
        const yy = yyRaw.length === 2 ? `20${yyRaw}` : yyRaw;
        const month = Number(mm);
        const day = Number(dd);
        // These tills print DD/MM; reject anything that cannot be one so a
        // random "12.50 30" in the body is not mistaken for a date.
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
          purchasedAt = `${yy}-${mm}-${dd}`;
        }
      }
    }

    const amounts = (row.match(MONEY) ?? []).flatMap((m) => {
      const c = parseCents(m);
      return c === null ? [] : [c];
    });

    // A weight on its own row belongs to the item printed above it. Applied
    // before anything else, because this row's "8,99 EUR/kg" is a rate, not a
    // line total, and reading it as one would invent a purchase.
    const weightRow = row.match(WEIGHT_ROW);
    if (weightRow) {
      const previous = items[items.length - 1];
      if (previous) {
        const q = Number.parseFloat(weightRow[1].replace(",", "."));
        if (Number.isFinite(q) && q > 0) {
          previous.quantity = q;
          previous.unit = weightRow[2].toLowerCase();
        }
      }
      continue;
    }

    // The printed totals are read out of the noise rows rather than skipped
    // with them — they are the only numbers that can say the parse came up
    // short. "Goederen" (goods) is preferred over "Te betalen" because the
    // latter includes the bottle deposit, which is not a line and would make
    // an otherwise perfect parse look wrong by 30 cents.
    if (NOISE.test(row)) {
      if (/\b(?:goederen)\b/i.test(row) && amounts.length) {
        goodsTotal = amounts[amounts.length - 1];
      } else if (
        total === null &&
        /\b(?:total|te betalen)\b/i.test(row) &&
        !/sous[- ]?total/i.test(row) &&
        amounts.length
      ) {
        total = amounts[amounts.length - 1];
      }
      continue;
    }

    // A wrapped line: the label was too long for its row, so the numbers landed
    // on the next one. Only ever a bare row of amounts, so it cannot swallow a
    // real product.
    if (pending && amounts.length > 0 && !/\p{L}/u.test(row.replace(MONEY, ""))) {
      const lineTotal = totalFrom(amounts, pending.quantity);
      if (lineTotal !== null && lineTotal > 0) {
        items.push({
          rawLabel: normaliseLabel(pending.label),
          quantity: pending.quantity,
          unit: pending.unit,
          lineTotal,
        });
      }
      pending = null;
      continue;
    }
    pending = null;

    const leading = row.match(LEADING_QTY);
    let quantity = leading ? Number.parseFloat(leading[1].replace(",", ".")) : 1;
    let unit = leading?.[2]?.toLowerCase() ?? "unit";
    if (!Number.isFinite(quantity) || quantity <= 0) {
      quantity = 1;
      unit = "unit";
    }
    // "st"/"pc"/"x" are ways of writing "each"; they are counts, not measures.
    if (["st", "pc", "x"].includes(unit)) unit = "unit";

    const counted = leading ? null : row.match(COUNTED);

    // Strip the quantity, then the inline "4 x 0,45" arithmetic, and only then
    // the money columns. Order matters: `COUNTED` needs the price still
    // attached to recognise the multiplication, so removing money first would
    // leave a bare "4 x" stranded in the product's name.
    let label = row.replace(LEADING_QTY, "");
    if (counted) label = label.replace(COUNTED, " ");
    label = label.replace(MONEY, " ").replace(/\b(?:EUR|€)\b/gi, " ");
    if (counted) quantity = Number.parseInt(counted[1], 10);

    // A pack size in the name is a real quantity: "RIZ LONG 1KG" at 1,89 is
    // 1,89/kg, and reading it as "1 unit" throws away a usable price.
    if (!leading && !counted) {
      const pack = label.match(PACK_SIZE);
      if (pack) {
        const packQty = Number.parseFloat(pack[1].replace(",", "."));
        if (Number.isFinite(packQty) && packQty > 0) {
          quantity = packQty;
          unit = pack[2].toLowerCase();
          label = label.replace(PACK_SIZE, " ");
        }
      }
    }

    label = label
      .replace(/[^\p{L}\p{N}%.'&/ -]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();

    // A row with numbers but no letters is a subtotal, a card digit group, or
    // OCR noise — never a product.
    if (label.length < 2 || !/\p{L}/u.test(label)) continue;

    if (amounts.length === 0) {
      // A label with a quantity and no price yet: its numbers are probably on
      // the next row. Held rather than dropped.
      if (leading) pending = { label, quantity, unit };
      continue;
    }

    const lineTotal = totalFrom(amounts, quantity);
    // Zero and negative rows are refunds, discounts and separators, none of
    // which is a purchase at a price.
    if (lineTotal === null || lineTotal <= 0) continue;

    items.push({ rawLabel: normaliseLabel(label), quantity, unit, lineTotal });
  }

  return {
    vendorName: vendorFrom(rows),
    purchasedAt,
    // Goods wins when the receipt separates it from the amount tendered.
    total: goodsTotal ?? total,
    items,
    rows,
  };
}

/**
 * The chains worth recognising by name, France and Belgium. Matching a known
 * brand beats the header heuristic because the biggest text on a receipt is
 * often a slogan or the store's address, not the name you would file it under.
 */
const KNOWN_VENDORS = [
  "Lidl",
  "Aldi",
  "Carrefour",
  "Intermarché",
  "Leclerc",
  "Auchan",
  "Casino",
  "Monoprix",
  "Franprix",
  "Super U",
  "Hyper U",
  "Grand Frais",
  "Picard",
  "Biocoop",
  "Naturalia",
  "Action",
  "Netto",
  "Cora",
  "Match",
  // Belgium
  "Delhaize",
  "Colruyt",
  "Albert Heijn",
  "Okay",
  "Spar",
  "Bio-Planet",
  "Cru",
  "The Barn",
  "Färm",
  "Sequoia",
];

/**
 * Which shop this is. Looks for a known chain anywhere in the header, then
 * falls back to the first row that reads like a name.
 *
 * Null rather than a guess when neither works: the review screen asks, and an
 * invented vendor would fragment a product's price history across two shops
 * that are really one.
 */
function vendorFrom(rows: string[]): string | null {
  const header = rows.slice(0, 10);
  for (const row of header) {
    for (const known of KNOWN_VENDORS) {
      // Accent- and case-insensitive: "INTERMARCHE" on a till roll is
      // "Intermarché" in the list.
      if (fold(row).includes(fold(known))) return known;
    }
  }
  for (const row of header) {
    const cleaned = row
      .replace(/[^\p{L} ]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length >= 3 && !NOISE.test(cleaned)) return cleaned;
  }
  return null;
}

/**
 * Lowercase, expand ligatures, strip accents. The comparison key for anything a
 * person might write two ways.
 *
 * Ligatures are expanded before the accent pass because they are not accents:
 * "\u0153" is its own letter (U+0152), so NFD leaves it whole and "B\u0152UF" never
 * matches a product recorded as "Boeuf". French food labels are full of b\u0153uf
 * and \u0153uf, so without this the two most expensive lines on a meat receipt stay
 * uncategorised \u2014 and an uncategorised line teaches the price history nothing.
 */
export function fold(s: string): string {
  return s
    .replace(/\u0153/gi, "oe")
    .replace(/\u00e6/gi, "ae")
    .replace(/\u00df/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** The vendor key: folded and stripped of punctuation, so "E.Leclerc" === "E Leclerc". */
export function vendorSlug(name: string): string {
  return fold(name)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/ /g, "-");
}

/** The alias key: what a printed label normalises to before it is matched. */
export function normaliseLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim().toUpperCase();
}
