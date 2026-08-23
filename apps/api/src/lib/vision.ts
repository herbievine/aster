import { rowsFromVision } from "./receipt.js";

/**
 * Google Cloud Vision, called with a plain API key rather than a service
 * account — this is one endpoint doing one thing, and a key in the environment
 * is the whole integration.
 */
const ENDPOINT = "https://vision.googleapis.com/v1/images:annotate";

export class VisionError extends Error {}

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
  if (!key) throw new VisionError("GOOGLE_VISION_API_KEY is not set");

  const res = await fetch(`${ENDPOINT}?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [
        {
          image: { content: imageBase64 },
          features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
          // French receipts, with English as the fallback for brand names.
          imageContext: { languageHints: ["fr", "en"] },
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new VisionError(`vision ${res.status}: ${(await res.text()).slice(0, 300)}`);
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
  if (first?.error?.message) throw new VisionError(first.error.message);
  return rowsFromVision(first?.textAnnotations ?? []);
}
