import { nanoid } from "nanoid";

/**
 * Background jobs for work that takes longer than a request may.
 *
 * Reading a receipt takes 20-110 seconds, and **Cloudflare gives a proxied
 * request 100 seconds before it returns a 524 and discards whatever the origin
 * was about to say.** A slow read therefore cannot be answered inline: the
 * ceiling is not ours to raise, and no retry budget fits underneath it.
 *
 * So scanning starts a job and answers immediately with its id; the client
 * polls. Each poll is a fast request, well inside any proxy's patience, and the
 * work is free to take as long as it takes.
 *
 * Held in memory on purpose. A scan in flight is worth nothing after a restart
 * — the photo is still on the phone, and starting again costs one tap — so
 * persisting it would buy nothing and cost a table.
 */

export type JobState<T> =
  | { status: "pending" }
  | { status: "done"; result: T }
  | { status: "error"; error: string };

interface Entry<T> {
  state: JobState<T>;
  /** When it finished, or was created if still running. Drives the sweep. */
  touchedAt: number;
}

/**
 * How long a finished job stays readable. Long enough for a phone that slept
 * mid-scan to come back and collect its result; short enough that a day of
 * scanning cannot grow without bound.
 */
const TTL_MS = 15 * 60_000;

const entries = new Map<string, Entry<unknown>>();

/** Drop anything past its welcome. Called on create, so it needs no timer. */
function sweep(): void {
  const cutoff = Date.now() - TTL_MS;
  for (const [id, entry] of entries) {
    if (entry.touchedAt < cutoff) entries.delete(id);
  }
}

/**
 * Start `work` and return an id to poll.
 *
 * The promise is deliberately not awaited, and its rejection is captured into
 * the job rather than escaping — an unhandled rejection here would take the
 * process down long after the request that caused it was answered.
 */
export function start<T>(work: () => Promise<T>, onError: (err: unknown) => string): string {
  sweep();
  const id = nanoid();
  entries.set(id, { state: { status: "pending" }, touchedAt: Date.now() });
  work()
    .then((result) => entries.set(id, { state: { status: "done", result }, touchedAt: Date.now() }))
    .catch((err) =>
      entries.set(id, { state: { status: "error", error: onError(err) }, touchedAt: Date.now() }),
    );
  return id;
}

/** The job's current state, or null once it has expired or never existed. */
export function peek<T>(id: string): JobState<T> | null {
  const entry = entries.get(id);
  return entry ? (entry.state as JobState<T>) : null;
}
