/**
 * The Monday of the week containing `date`, as YYYY-MM-DD.
 *
 * Mirrors `mondayOf` in the API, which is what stamps a plan's `weekOf`. The
 * two have to agree or the home screen will never recognise the plan it just
 * created as being for this week.
 */
export function mondayOf(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  // getUTCDay is 0 for Sunday, which belongs to the week that started six days
  // earlier rather than the one starting tomorrow.
  const offset = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}
