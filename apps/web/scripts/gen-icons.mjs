// Dependency-free PNG icon generator: a dark tile with a green asterisk.
//
// The mark is an asterisk because that is what an aster is — the flower is
// named for the star shape, and six spokes is the most legible version of it at
// 32 pixels, which is where an icon actually has to survive.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "public");
fs.mkdirSync(OUT, { recursive: true });

const BG = [11, 12, 10];
const FG = [62, 207, 142];

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

function encodePNG(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Six spokes through the centre, drawn by testing each pixel against each
 * spoke's own rotated frame. Sampled 3x3 per pixel because a diagonal bar with
 * hard edges crawls badly at small sizes, and this is the cheapest antialiasing
 * that exists.
 */
function draw(size) {
  const buf = Buffer.alloc(size * size * 4);
  const c = size / 2;
  const arms = 6;
  const halfLength = size * 0.33;
  const halfWidth = size * 0.058;
  const angles = Array.from({ length: arms }, (_, i) => (Math.PI * i) / arms);

  const covered = (x, y) => {
    const dx = x - c;
    const dy = y - c;
    for (const a of angles) {
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      // Project into the spoke's frame: along it, and across it.
      const along = dx * cos + dy * sin;
      const across = -dx * sin + dy * cos;
      if (Math.abs(along) <= halfLength && Math.abs(across) <= halfWidth) return true;
    }
    return false;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          if (covered(x + (sx + 0.5) / 3, y + (sy + 0.5) / 3)) hits++;
        }
      }
      const t = hits / 9;
      const i = (y * size + x) * 4;
      buf[i] = Math.round(BG[0] + (FG[0] - BG[0]) * t);
      buf[i + 1] = Math.round(BG[1] + (FG[1] - BG[1]) * t);
      buf[i + 2] = Math.round(BG[2] + (FG[2] - BG[2]) * t);
      buf[i + 3] = 255;
    }
  }
  return encodePNG(size, buf);
}

for (const [name, size] of [
  ["icon-192.png", 192],
  ["icon-512.png", 512],
  ["apple-touch-icon.png", 180],
]) {
  fs.writeFileSync(path.join(OUT, name), draw(size));
  console.log("wrote", name);
}

// The SVG favicon is authored rather than traced from the raster, so it stays
// crisp at any size the browser asks for.
const spokes = Array.from({ length: 6 }, (_, i) => {
  const a = (180 * i) / 6;
  return `<rect x="44.2" y="17" width="11.6" height="66" rx="5.8" transform="rotate(${a} 50 50)"/>`;
}).join("");
fs.writeFileSync(
  path.join(OUT, "favicon.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#0b0c0a"/><g fill="#3ecf8e">${spokes}</g></svg>\n`,
);
console.log("wrote favicon.svg");
