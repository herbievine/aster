/**
 * Parser checks for the receipt reader.
 *
 * Feeds synthetic Google Vision output — words with bounding boxes, laid out
 * like a real till roll — through the same code path a photograph takes, and
 * asserts what comes out. It covers the parser, not the network: the Vision
 * call itself is one fetch, while the row rebuilding and line reading are where
 * the actual risk lives.
 *
 *   pnpm test
 */

import { fold, parseReceipt, rowsFromVision } from "../src/lib/receipt.ts";
import { unitPriceCents } from "../src/lib/units.ts";

/**
 * Build Vision-shaped annotations from a visual layout.
 *
 * Each row is `[y, [text, x], ...]`, so a test reads like the receipt it
 * describes. Index 0 of the real payload is the whole text block, which the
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

/**
 * Turn annotations through `degrees`, as photographing a receipt sideways does.
 *
 * Every vertex moves by the same rotation, so a word's first-to-second vertex
 * still runs along its own baseline — which is exactly the signal the parser
 * uses to straighten the page again.
 */
function rotate(annotations, degrees) {
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return annotations.map((ann) => ({
    ...ann,
    boundingPoly: {
      vertices: (ann.boundingPoly?.vertices ?? []).map((v) => ({
        x: Math.round(v.x * cos - v.y * sin) + 2000,
        y: Math.round(v.x * sin + v.y * cos) + 2000,
      })),
    },
  }));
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

function section(name) {
  console.log(`\n${name}`);
}

// ---------------------------------------------------------------------------
// A French till roll: one price column, weights on their own continuation row.
// ---------------------------------------------------------------------------

const french = annotate([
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

section("french receipt (single price column)");
const fr = parseReceipt(rowsFromVision(french));

check("vendor is recognised as a known chain", fr.vendorName, "Lidl");
check("date is read as ISO", fr.purchasedAt, "2026-08-15");
check("printed total is read", fr.total, 1777);
check("furniture rows are not groceries", fr.items.length, 4);

// The weight is printed on the row *below* the item, which is how every French
// till does it. Without this the most price-sensitive lines on the receipt —
// meat, fish, loose produce — would all be recorded as "1 unit".
check("weight on the following row is attached to the item", fr.items[0], {
  rawLabel: "PLT BLC FILET",
  quantity: 0.9,
  unit: "kg",
  lineTotal: 809,
});

// A pack size printed in the name is a real quantity: "RIZ LONG 1KG" for 1,89
// is 1,89/kg, and reading it as "1 unit" would throw away a usable price.
check("pack size in the label becomes the quantity", fr.items[1], {
  rawLabel: "RIZ LONG",
  quantity: 1,
  unit: "kg",
  lineTotal: 189,
});
check("counted line keeps its count and drops the arithmetic from the label", fr.items[2], {
  rawLabel: "YAOURT NATURE",
  quantity: 4,
  unit: "unit",
  lineTotal: 180,
});
check("a volume pack size is read the same way", fr.items[3], {
  rawLabel: "HUILE OLIVE",
  quantity: 75,
  unit: "cl",
  lineTotal: 599,
});
check(
  "lines add up to the printed total",
  fr.items.reduce((s, i) => s + i.lineTotal, 0),
  fr.total,
);

// ---------------------------------------------------------------------------
// A real Belgian receipt (The Barn, Etterbeek). Three numeric columns —
// Prijs, Totaal, LG — with the quantity printed first. Taking "the last price
// on the row" here reads every line as costing 0,00 and drops the lot.
// ---------------------------------------------------------------------------

const X = { qty: 20, label: 110, prijs: 470, totaal: 570, lg: 660 };
const line = (y, qty, label, prijs, totaal, lg) => [
  y,
  [qty, X.qty],
  [label, X.label],
  [prijs, X.prijs],
  [totaal, X.totaal],
  [lg, X.lg],
];

const belgian = annotate([
  [40, ["THE", 150], ["BARN", 200]],
  [70, ["BIO", 150], ["MARKET", 195]],
  [100, ["Place", 60], ["Saint-Pierre", 110], ["38,", 220], ["Etterbeek", 260]],
  [130, ["Tel.", 60], ["0478", 100], ["15", 145], ["89", 175], ["10", 205]],
  [160, ["BE-BIO-01", 100]],
  [190, ["Ticket:", 20], ["2000301", 90], ["Datum:", 170], ["23/08/2026", 240], ["11:37:58", 340]],
  [220, ["KASSA3", 20], ["-", 100], ["Geholpen", 120], ["door:", 200], ["EVA", 250]],
  [
    250,
    ["Aant", 20],
    ["Onschrijving", 110],
    ["Prijs", X.prijs],
    ["Totaal", X.totaal],
    ["LG", X.lg],
  ],
  line(285, "1", "Filet de Poulet", "11,41", "11,41", "0,00"),
  line(315, "0,415 kg", "Raisin Noir", "3,82", "1,59", "0,00"),
  line(345, "0,508 kg", "Hache Boeuf", "24,45", "12,42", "0,00"),
  line(375, "0,514 kg", "Hache Boeuf Noyers", "24,45", "12,57", "0,00"),
  line(405, "0,285 kg", "Champignon Blanc", "9,08", "2,59", "0,00"),
  line(435, "0,520 kg", "Carotte", "1,61", "0,84", "0,00"),
  line(465, "1", "Coulis de tomates", "2,16", "2,16", "0,00"),
  line(495, "2", "Yaourt Entier", "2,92", "5,84", "0,30"),
  // A label too long for its row: the numbers wrapped onto the next one.
  [525, ["2", X.qty], ["Ble dur complet GR - Spaghetti n6 500g", X.label]],
  [555, ["1,63", X.prijs], ["3,26", X.totaal], ["0,00", X.lg]],
  line(585, "1,410 kg", "Courgette", "2,89", "4,07", "0,00"),
  line(615, "0,255 kg", "Citron", "4,06", "1,04", "0,00"),
  line(645, "0,125 kg", "Ail Sec", "11,33", "1,42", "0,00"),
  line(675, "0,900 kg", "Pomme Jonagold", "1,95", "1,76", "0,00"),
  [715, ["Te", 20], ["betalen", 50], ["61,27", 300], ["EUR", 380]],
  [745, ["Afgerond:", 20], ["61,25", 300], ["EUR", 380]],
  [775, ["Betaling:", 20], ["BANCONTACT", 110], ["61,27", 300]],
  [805, ["Leeggoed", 20], ["geleverd:", 110], ["0,30", 300]],
  [835, ["Leeggoed", 20], ["terug", 110], [":", 180], ["0,00", 300]],
  [865, ["Goederen", 20], [":", 180], ["60,97", 300]],
]);

section("belgian receipt (Prijs / Totaal / LG columns, quantity first)");
const be = parseReceipt(rowsFromVision(belgian));

check("vendor is recognised", be.vendorName, "The Barn");
check("date is read as ISO", be.purchasedAt, "2026-08-23");
// "Te betalen" is 61,27 because it includes the 0,30 bottle deposit. "Goederen"
// is the goods total, and the only one the lines can reconcile against.
check("the goods total wins over the amount tendered", be.total, 6097);
check("every product line is found", be.items.length, 13);

check("a counted line reads the Totaal column, not LG", be.items[0], {
  rawLabel: "FILET DE POULET",
  quantity: 1,
  unit: "unit",
  lineTotal: 1141,
});
check("a weighed line keeps its kg and takes Totaal, not Prijs", be.items[1], {
  rawLabel: "RAISIN NOIR",
  quantity: 0.415,
  unit: "kg",
  lineTotal: 159,
});
check("a multiple takes quantity x Prijs", be.items[7], {
  rawLabel: "YAOURT ENTIER",
  quantity: 2,
  unit: "unit",
  lineTotal: 584,
});
check("a wrapped label picks up the numbers from the row below", be.items[8], {
  rawLabel: "BLE DUR COMPLET GR - SPAGHETTI N6 500G",
  quantity: 2,
  unit: "unit",
  lineTotal: 326,
});

check(
  "the parsed lines reconcile against the goods total",
  be.items.reduce((s, i) => s + i.lineTotal, 0),
  be.total,
);

// The whole point of reading a receipt: a comparable price per kilo.
check(
  "0,508 kg of mince for 12,42 is 24,45/kg",
  unitPriceCents(be.items[2].lineTotal, be.items[2].quantity, be.items[2].unit, "kg"),
  2445,
);

// ---------------------------------------------------------------------------
// The same receipt, photographed sideways — which is how a long thin receipt
// actually gets photographed.
// ---------------------------------------------------------------------------

section("rotation");
for (const degrees of [90, -90, 180, 7]) {
  const turned = parseReceipt(rowsFromVision(rotate(belgian, degrees)));
  check(
    `${degrees}deg: same items, same totals`,
    { items: turned.items.length, total: turned.total, first: turned.items[0]?.lineTotal },
    { items: 13, total: 6097, first: 1141 },
  );
}

// ---------------------------------------------------------------------------

// Matching a printed label to a product you already have is what stops you
// re-categorising the same thing every week.
section("label folding");
check("a ligature matches its expansion", fold("HACHÉ BŒUF"), fold("Hache Boeuf"));
check("accents are ignored", fold("Crème Fraîche"), fold("creme fraiche"));
check("oeuf matches its ligature", fold("ŒUFS"), "oeufs");
check("different products still differ", fold("Boeuf") === fold("Poulet"), false);

section("unit conversion");
check("900 g of chicken for 8,09 is 8,99/kg", unitPriceCents(809, 0.9, "kg", "kg"), 899);
check("500 g for 0,85 is 1,70/kg", unitPriceCents(85, 500, "g", "kg"), 170);
check("75 cl for 5,99 is 7,99/L", unitPriceCents(599, 75, "cl", "L"), 799);
check("grams cannot be priced per litre", unitPriceCents(599, 500, "g", "L"), null);
check("a zero quantity yields no price", unitPriceCents(599, 0, "kg", "kg"), null);

console.log(failures === 0 ? "\nall checks passed\n" : `\n${failures} check(s) FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
