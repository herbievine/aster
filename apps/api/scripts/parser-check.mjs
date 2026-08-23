/**
 * Parser check for the receipt reader.
 *
 * Feeds synthetic Google Vision output — words with bounding boxes, laid out
 * like a real till roll — through the same code path a photograph takes, and
 * asserts what comes out. It covers the parser, not the network: the Vision
 * call itself is one fetch, while the row rebuilding and line reading are where
 * the actual risk lives.
 *
 *   node --experimental-strip-types scripts/parser-check.mjs
 *   (or: pnpm exec tsx scripts/parser-check.mjs)
 */

import { parseReceipt, rowsFromVision } from "../src/lib/receipt.ts";
import { unitPriceCents } from "../src/lib/units.ts";

/**
 * Build Vision-shaped annotations from a visual layout.
 *
 * Each row is `[y, [text, x], ...]`, so a test reads like the receipt it
 * describes. Index 0 of the real payload is the full text block, which the
 * parser skips, so a placeholder stands in for it.
 */
function annotate(rows) {
  const out = [{ description: "FULL", boundingPoly: { vertices: [] } }];
  for (const [y, ...words] of rows) {
    for (const [text, x] of words) {
      const w = text.length * 9;
      out.push({
        description: text,
        boundingPoly: {
          vertices: [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + 20 },
            { x, y: y + 20 },
          ],
        },
      });
    }
  }
  return out;
}

let failures = 0;
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`  ok   ${label}`);
  } else {
    failures++;
    console.log(`  FAIL ${label}\n         expected ${e}\n         actual   ${a}`);
  }
}

// A receipt with the three line shapes that matter: a weighed item, a counted
// item, and a plain one — plus the furniture that must not become groceries.
const annotations = annotate([
  [40, ["LIDL", 120]],
  [70, ["12", 100], ["RUE", 130], ["DES", 175], ["LILAS", 215]],
  [100, ["15/08/2026", 110], ["14:32", 210]],
  [150, ["PLT", 20], ["BLC", 55], ["FILET", 95], ["8,09", 320]],
  [175, ["0,900", 40], ["kg", 90], ["x", 115], ["8,99", 140], ["EUR/kg", 190]],
  [205, ["RIZ", 20], ["LONG", 55], ["1KG", 105], ["1,89", 320]],
  [235, ["YAOURT", 20], ["NATURE", 85], ["4", 150], ["x", 175], ["0,45", 200], ["1,80", 320]],
  [265, ["HUILE", 20], ["OLIVE", 75], ["75CL", 130], ["5,99", 320]],
  [305, ["SOUS-TOTAL", 20], ["17,77", 320]],
  [335, ["TOTAL", 20], ["17,77", 320]],
  [365, ["CARTE", 20], ["BANCAIRE", 75], ["17,77", 320]],
  [395, ["MERCI", 20], ["DE", 80], ["VOTRE", 110], ["VISITE", 165]],
]);

const rows = rowsFromVision(annotations);
console.log("\nrebuilt rows:");
for (const r of rows) console.log(`    | ${r}`);

const parsed = parseReceipt(rows);

console.log("\nchecks:");
check("vendor is recognised as a known chain", parsed.vendorName, "Lidl");
check("date is read as ISO", parsed.purchasedAt, "2026-08-15");
check("printed total is read", parsed.total, 1777);
check("furniture rows are not groceries", parsed.items.length, 4);

// The weight is printed on the row *below* the item, which is how every French
// till does it. Without this the most price-sensitive lines on the receipt —
// meat, fish, loose produce — would all be recorded as "1 unit".
check("weight on the following row is attached to the item", parsed.items[0], {
  rawLabel: "PLT BLC FILET",
  quantity: 0.9,
  unit: "kg",
  lineTotal: 809,
});

// A pack size printed in the name is a real quantity: "RIZ LONG 1KG" for 1,89
// is 1,89/kg, and reading it as "1 unit" would throw away a usable price. The
// size leaves the label, which is harmless because aliases are matched against
// the same normalisation every time.
check("pack size in the label becomes the quantity", parsed.items[1], {
  rawLabel: "RIZ LONG",
  quantity: 1,
  unit: "kg",
  lineTotal: 189,
});
check("counted line keeps its count and drops the arithmetic from the label", parsed.items[2], {
  rawLabel: "YAOURT NATURE",
  quantity: 4,
  unit: "unit",
  lineTotal: 180,
});
check("a volume pack size is read the same way", parsed.items[3], {
  rawLabel: "HUILE OLIVE",
  quantity: 75,
  unit: "cl",
  lineTotal: 599,
});

// The rate on a weight row ("8,99 EUR/kg") is a price per kilo, not a line
// total. Counting it as a purchase would invent a fifth item and break the
// reconciliation against the printed total.
check("a weight row never becomes an item of its own", parsed.items.length, 4);

// The parsed lines must reconcile against the printed total, which is the
// cheap check that catches a dropped or doubled row.
check(
  "lines add up to the printed total",
  parsed.items.reduce((s, i) => s + i.lineTotal, 0),
  parsed.total,
);

console.log("\nunit conversion:");
check("900 g of chicken for 8,09 is 8,99/kg", unitPriceCents(809, 0.9, "kg", "kg"), 899);
check("500 g for 0,85 is 1,70/kg", unitPriceCents(85, 500, "g", "kg"), 170);
check("75 cl for 5,99 is 7,99/L", unitPriceCents(599, 75, "cl", "L"), 799);
check("grams cannot be priced per litre", unitPriceCents(599, 500, "g", "L"), null);
check("a zero quantity yields no price", unitPriceCents(599, 0, "kg", "kg"), null);

console.log(failures === 0 ? "\nall checks passed\n" : `\n${failures} check(s) FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
