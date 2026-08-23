import { parseCents } from "./units.js";

/**
 * Turning a photographed till roll into line items.
 *
 * Google Vision does OCR, not comprehension: it returns words and where they
 * sat on the page. Everything below is the deterministic half — rebuild the
 * rows, then read each row as "label … quantity … price". It is wrong often
 * enough that nothing here writes to the database directly; a parse is a
 * *proposal* that the review screen makes you confirm. That is why every
 * function returns its best guess rather than throwing: a half-read receipt you
 * can correct beats an error you can only retry.
 */

/** One word as Vision reports it, reduced to what row-building needs. */
interface Word {
  text: string;
  /** Left edge and vertical midpoint, in page pixels. */
  x: number;
  midY: number;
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
 * Vision's own `fullTextAnnotation.text` is not usable here: it reads in
 * paragraph order, which on a two-column till roll interleaves labels and
 * prices unpredictably. Grouping by vertical position instead keeps each
 * printed row intact, which is the only thing that ties a price to its item.
 */
export function rowsFromVision(annotations: VisionAnnotation[]): string[] {
  // Index 0 is the whole block of text; the words start at 1.
  const words: Word[] = [];
  for (const a of annotations.slice(1)) {
    const vs = a.boundingPoly?.vertices ?? [];
    if (vs.length < 4) continue;
    const ys = vs.map((v) => v.y ?? 0);
    const xs = vs.map((v) => v.x ?? 0);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    words.push({
      text: a.description,
      x: Math.min(...xs),
      midY: (top + bottom) / 2,
      height: Math.max(1, bottom - top),
    });
  }
  if (words.length === 0) return [];

  // Tolerance scales with the type size, so the same code handles a close-up
  // and a photo of a long receipt taken from further back. The median resists
  // the occasional giant "TOTAL" or OCR artefact skewing a mean.
  const heights = words.map((w) => w.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)];
  const tolerance = medianHeight * 0.6;

  words.sort((a, b) => a.midY - b.midY);
  const rows: Word[][] = [];
  for (const w of words) {
    const row = rows[rows.length - 1];
    // Compare against the row's first word rather than a running average: a
    // slightly skewed photo drifts, and an average lets that drift accumulate
    // until two printed rows silently merge into one.
    if (row && Math.abs(w.midY - row[0].midY) <= tolerance) row.push(w);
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
 * Rows that are receipt furniture rather than things you bought. Matched as
 * whole words so a product with "carte" in its name is not silently dropped.
 */
const NOISE =
  /\b(?:sous[- ]?total|total|tva|t\.v\.a|montant|carte|cb\b|especes|esp[èe]ces|rendu|monnaie|reglement|r[èe]glement|paiement|bancaire|ticket|merci|au revoir|siret|caisse|caissier|vendeur|client|fidelit[ée]|fid[ée]lit[ée]|remise|avantage|economie|[ée]conomie|solde|dont|arrondi|nombre d.articles|articles?\s*:|bon d.achat|cumul|points?)\b/i;

/** A price at the end of a row: "8,99", "8.99 €", "12,30 EUR". */
const TRAILING_PRICE = /(-?\d+[.,]\d{2})\s*(?:€|EUR)?\s*[A-Z]?$/i;

/**
 * A weighed line: "1,234 kg x 8,99 €/kg". The quantity and its unit are printed
 * explicitly, which is the only case where the receipt tells us the unit
 * outright rather than us having to assume one.
 */
const WEIGHED = /(\d+[.,]?\d*)\s*(kg|g|gr|l|ml|cl|dl)\b\s*(?:x|\*|à|a)?\s*(\d+[.,]\d{2})?/i;

/** A counted line: "3 x 1,50" — three of something at 1,50 each. */
const COUNTED = /(?:^|\s)(\d{1,3})\s*(?:x|\*)\s*(\d+[.,]\d{2})/i;

/**
 * A weight printed on its own row, under the item it belongs to:
 *
 *     PLT BLC FILET              8,09
 *     0,900 kg x 8,99 EUR/kg
 *
 * This is how every French till prints anything sold by weight, and it is
 * exactly the case where price-per-kilo matters most. Read only as a whole row
 * — anchored at both ends — so a product whose *name* contains a weight
 * ("RIZ LONG 1KG") is never mistaken for one.
 */
const WEIGHT_ROW =
  /^(\d+[.,]?\d*)\s*(kg|g|gr|l|ml|cl|dl)\s*(?:x|\*)\s*(\d+[.,]\d{2})\s*(?:€|EUR)?\s*\/?\s*(?:kg|g|l|ml|cl|dl)?$/i;

/** A date in any of the forms French tills print. */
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
  /** Printed total in cents, for checking the lines add up. */
  total: number | null;
  items: ParsedItem[];
  /** Every rebuilt row, kept so the review screen can show the original. */
  rows: string[];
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
  let purchasedAt: string | null = null;

  for (const row of rows) {
    if (purchasedAt === null) {
      const d = row.match(DATE);
      if (d) {
        const [, dd, mm, yyRaw] = d;
        const yy = yyRaw.length === 2 ? `20${yyRaw}` : yyRaw;
        const month = Number(mm);
        const day = Number(dd);
        // Tills print DD/MM; reject anything that cannot be one so a random
        // "12.50 30" in the body is not mistaken for a date.
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
          purchasedAt = `${yy}-${mm}-${dd}`;
        }
      }
    }

    // A weight on its own row belongs to the item printed above it. Applied
    // before anything else, because this row has a price in it ("8,99 EUR/kg")
    // that is a rate, not a line total, and reading it as one would invent a
    // purchase that never happened.
    const weightRow = row.match(WEIGHT_ROW);
    if (weightRow) {
      const previous = items[items.length - 1];
      if (previous) {
        const quantity = Number.parseFloat(weightRow[1].replace(",", "."));
        if (Number.isFinite(quantity) && quantity > 0) {
          previous.quantity = quantity;
          previous.unit = weightRow[2].toLowerCase();
        }
      }
      continue;
    }

    const priceMatch = row.match(TRAILING_PRICE);

    // The printed total is read from the noise rows, not skipped with them —
    // it is the one number that can tell you the parse came up short.
    if (NOISE.test(row)) {
      if (total === null && /\btotal\b/i.test(row) && !/sous[- ]?total/i.test(row) && priceMatch) {
        total = parseCents(priceMatch[1]);
      }
      continue;
    }

    if (!priceMatch) continue;
    const lineTotal = parseCents(priceMatch[1]);
    // Zero and negative rows are refunds, discounts and separators, none of
    // which are a purchase at a price.
    if (lineTotal === null || lineTotal <= 0) continue;

    // The label is whatever precedes the numeric tail. Stripped of the quantity
    // arithmetic too, so "PATES 3 x 1,50" is remembered as "PATES" — the alias
    // has to match next week when you buy two.
    const label = row
      .slice(0, priceMatch.index)
      .replace(WEIGHED, " ")
      .replace(COUNTED, " ")
      .replace(/[^\p{L}\p{N}%.'&/ -]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    // A row with a price but no letters is a subtotal, a card digit group, or
    // OCR noise — never a product.
    if (label.length < 2 || !/\p{L}/u.test(label)) continue;

    const weighed = row.match(WEIGHED);
    const counted = row.match(COUNTED);

    let quantity = 1;
    let unit = "unit";
    if (weighed) {
      quantity = Number.parseFloat(weighed[1].replace(",", "."));
      unit = weighed[2].toLowerCase();
    } else if (counted) {
      quantity = Number.parseInt(counted[1], 10);
    }
    // A zero or unreadable quantity would make €/unit infinite, so fall back to
    // the one thing that is always true: you bought at least one of it.
    if (!Number.isFinite(quantity) || quantity <= 0) {
      quantity = 1;
      unit = "unit";
    }

    items.push({ rawLabel: label.toUpperCase(), quantity, unit, lineTotal });
  }

  return { vendorName: vendorFrom(rows), purchasedAt, total, items, rows };
}

/**
 * The chains worth recognising by name. Matching a known brand beats the header
 * heuristic because the biggest text on a receipt is often a slogan or the
 * store's address, not the name you would file it under.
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
    const cleaned = row.replace(/[^\p{L} ]+/gu, " ").trim();
    if (cleaned.length >= 3 && !NOISE.test(cleaned)) return cleaned;
  }
  return null;
}

/** Lowercase and strip accents, for comparing names people type inconsistently. */
export function fold(s: string): string {
  return s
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
