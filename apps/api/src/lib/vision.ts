import { rowsFromVision } from "./receipt.js";

/**
 * Google Cloud Vision, called with a plain API key rather than a service
 * account — this is one endpoint doing one thing, and a key in the environment
 * is the whole integration.
 */
const ENDPOINT = "https://vision.googleapis.com/v1/images:annotate";

/**
 * A scan that could not happen. Carries a message meant for a person standing
 * in their kitchen holding a receipt, not for a log.
 */
export class VisionError extends Error {}

/**
 * Turn Google's error into something worth showing.
 *
 * Vision reports every failure as a 403 or 400 with a paragraph of prose and a
 * console URL in it. Passed through verbatim that reaches the phone as a wall
 * of JSON, so the handful of causes that actually happen are named here and
 * everything else falls back to a short generic line. The raw text still goes
 * to the server log, which is where the detail belongs.
 */
function humanise(status: number, body: string): string {
  const detail = body.toLowerCase();
  if (detail.includes("billing")) {
    return "Receipt scanning is switched off: the Google Cloud project has no billing account. Enter the lines by hand for now.";
  }
  if (detail.includes("api_key_invalid") || detail.includes("api key not valid")) {
    return "The Google Vision key was rejected. Check GOOGLE_VISION_API_KEY.";
  }
  if (detail.includes("has not been used") || detail.includes("is disabled")) {
    return "The Vision API is not enabled on that Google Cloud project yet.";
  }
  if (detail.includes("quota") || status === 429) {
    return "Google Vision is out of quota for now. Try later, or enter the lines by hand.";
  }
  if (status === 403) return "Google Vision refused the request.";
  return "Google Vision could not read that image.";
}

/**
 * OCR one image and return its rebuilt text rows.
 *
 * `DOCUMENT_TEXT_DETECTION` rather than `TEXT_DETECTION`: it is the dense-text
 * model, and a till roll is dense text in a narrow column — the plain model
 * routinely drops the price column on long receipts.
 */
export async function ocrRows(imageBase64: string): Promise<string[]> {
  const key = process.env.GOOGLE_VISION_API_KEY;
  // Checked at call time, not at boot: the rest of the app — recipes, planning,
  // manually entered prices — works fine without a key, and refusing to start
  // would take all of it down over an optional integration.
  if (!key) throw new VisionError("Receipt scanning is not configured on this server.");

  const res = await fetch(`${ENDPOINT}?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [
        {
          image: { content: imageBase64 },
          features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
          // French and Dutch: Brussels tills print either, often on one roll.
          imageContext: { languageHints: ["fr", "nl", "en"] },
        },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    console.error(`vision ${res.status}: ${body.slice(0, 500)}`);
    throw new VisionError(humanise(res.status, body));
  }

  const body = (await res.json()) as {
    responses?: {
      textAnnotations?: {
        description: string;
        boundingPoly?: { vertices?: { x?: number; y?: number }[] };
      }[];
      error?: { message?: string };
    }[];
  };
  const first = body.responses?.[0];
  // Vision reports per-image failures inside a 200, so this is a real error path.
  if (first?.error?.message) {
    console.error(`vision per-image error: ${first.error.message}`);
    throw new VisionError(humanise(200, first.error.message));
  }
  return rowsFromVision(first?.textAnnotations ?? []);
}
