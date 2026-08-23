/**
 * Unit handling. Every price in this app is a price *per canonical unit*, so
 * this module is what makes two receipts comparable at all.
 *
 * There are exactly three canonical units — mass, volume, and countable things.
 * Anything printed on a receipt or typed into a recipe converts into one of
 * them, and a conversion that would cross between them is refused rather than
 * guessed: 500g of milk and 0.5L of milk are only the same if you know its
 * density, and this app does not.
 */

export const CANONICAL_UNITS = ["kg", "L", "unit"] as const;
export type CanonicalUnit = (typeof CANONICAL_UNITS)[number];

export function isCanonicalUnit(u: string): u is CanonicalUnit {
  return (CANONICAL_UNITS as readonly string[]).includes(u);
}

/**
 * How much of a canonical unit one of each written unit is worth. The keys are
 * lowercased, so lookup normalises case; "L" and "l" are the same litre.
 */
const FACTORS: Record<string, { unit: CanonicalUnit; factor: number }> = {
  mg: { unit: "kg", factor: 1e-6 },
  g: { unit: "kg", factor: 1e-3 },
  gr: { unit: "kg", factor: 1e-3 },
  kg: { unit: "kg", factor: 1 },
  ml: { unit: "L", factor: 1e-3 },
  cl: { unit: "L", factor: 1e-2 },
  dl: { unit: "L", factor: 1e-1 },
  l: { unit: "L", factor: 1 },
  // Countables. French receipts and recipes use all of these interchangeably.
  unit: { unit: "unit", factor: 1 },
  unite: { unit: "unit", factor: 1 },
  u: { unit: "unit", factor: 1 },
  pc: { unit: "unit", factor: 1 },
  piece: { unit: "unit", factor: 1 },
  x: { unit: "unit", factor: 1 },
};

/** The canonical unit a written unit belongs to, or null if unrecognised. */
export function familyOf(written: string): CanonicalUnit | null {
  return FACTORS[written.trim().toLowerCase()]?.unit ?? null;
}

/**
 * Convert a quantity into `target`.
 *
 * Returns null when the units are not the same kind of measurement, rather than
 * falling back to 1:1. A silent bad conversion here becomes a wrong €/kg, which
 * then wins the "cheapest vendor" comparison precisely because it is wrong.
 */
export function convert(quantity: number, written: string, target: CanonicalUnit): number | null {
  const entry = FACTORS[written.trim().toLowerCase()];
  if (!entry || entry.unit !== target) return null;
  return quantity * entry.factor;
}

/**
 * Price per canonical unit, in whole cents.
 *
 * `lineTotal` is already in cents, so this is integer money in and integer money
 * out; the float only exists inside the division. Rounded to the cent because a
 * fractional cent per kilo is not a number anyone can act on.
 *
 * Null when the quantity is zero or the units don't match — both mean "no price
 * can be derived", which the caller stores as an uncategorised line.
 */
export function unitPriceCents(
  lineTotalCents: number,
  quantity: number,
  written: string,
  target: CanonicalUnit,
): number | null {
  const q = convert(quantity, written, target);
  if (q === null || q <= 0) return null;
  return Math.round(lineTotalCents / q);
}

/** "8,99" / "8.99" / "€8.99" → 899 cents. Null when there is no number in it. */
export function parseCents(s: string): number | null {
  const m = s.replace(/\s|€|EUR/gi, "").match(/^-?\d+(?:[.,]\d{1,2})?$/);
  if (!m) return null;
  const n = Number.parseFloat(m[0].replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** 899 → "8,99 €". Display only; never round-tripped back into storage. */
export function formatCents(cents: number): string {
  return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}
