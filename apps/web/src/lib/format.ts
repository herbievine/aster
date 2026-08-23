/**
 * Display formatting. Everything money-shaped arrives from the API as whole
 * cents and is only ever turned into euros here, at the last moment before it
 * reaches the screen.
 */

/** 899 -> "8,99 €". */
export function euros(cents: number): string {
  return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}

/** 899, "kg" -> "8,99 €/kg". */
export function perUnit(cents: number, unit: string): string {
  return `${euros(cents)}/${unit}`;
}

/**
 * A shopping quantity, in the unit a person would actually write down.
 *
 * The database keeps everything in canonical units, which means small amounts
 * come out as "0.03 L". Below one whole unit it reads better scaled down, so
 * that becomes "30 ml" — the same number, in the form you would put on a list.
 */
export function quantity(amount: number, unit: string): string {
  if (unit === "kg" && amount < 1) return `${round(amount * 1000)} g`;
  if (unit === "L" && amount < 1) return `${round(amount * 1000)} ml`;
  if (unit === "unit") return `${round(amount)}`;
  return `${round(amount)} ${unit}`;
}

/** At most two decimals, with no trailing zeroes: 1.5 -> "1,5", 2 -> "2". */
function round(n: number): string {
  return (Math.round(n * 100) / 100).toString().replace(".", ",");
}

/** "2026-08-15" -> "15 Aug". Year included only when it is not this one. */
export function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** "2026-08-17" -> "Week of 17 Aug". */
export function weekLabel(iso: string): string {
  return `Week of ${shortDate(iso)}`;
}

/** 95 -> "1 h 35". Minutes alone below an hour. */
export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m}`;
}

/** Today, as the YYYY-MM-DD the API expects. */
export function today(): string {
  const d = new Date();
  // Built from local parts rather than toISOString, which would roll back a day
  // for anyone west of UTC late in the evening.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

/** Sentence case for the closed vocabularies the API serves ("slow-cooker"). */
export function label(value: string): string {
  const spaced = value.replace(/-/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
