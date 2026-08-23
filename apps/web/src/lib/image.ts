/**
 * Shrink a photo before it is uploaded.
 *
 * A phone camera produces 3-4 MB at 4032px wide. None of that resolution
 * survives contact with a receipt reader — the text is legible well below it —
 * and the size costs three times over: the upload from a phone on mobile data,
 * the request through the proxy, and the model's input tokens, which scale with
 * the image.
 *
 * 1600px on the long edge keeps a till roll's smallest print readable while
 * cutting a 3 MB photo to roughly 300 KB.
 */
const MAX_EDGE = 1600;
const QUALITY = 0.85;

/**
 * Returns a base64 JPEG (no data-URL prefix).
 *
 * Falls back to the untouched file if anything about the canvas path fails —
 * an oversized upload is worth far more than a scan that refuses to start.
 */
export async function downscale(file: File): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    // toDataURL rather than toBlob: the payload is base64 either way, so this
    // skips a Blob-to-base64 round trip.
    const dataUrl = canvas.toDataURL("image/jpeg", QUALITY);
    return dataUrl.replace(/^data:[^;]+;base64,/, "");
  } catch {
    return readAsBase64(file);
  }
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]+;base64,/, ""));
    reader.onerror = () => reject(new Error("Could not read that file"));
    reader.readAsDataURL(file);
  });
}
