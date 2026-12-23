import { dayOf } from "./limits.ts";
import type { ObservationStore } from "./store.ts";

/** How long rows are kept when `RETENTION_DAYS` is not usable (pilot spec, section 6). */
const DEFAULT_RETENTION_DAYS = 90;

/**
 * The pilot spec's commitment (section 6): rows are deleted after 90 days at
 * most. A setting may shorten retention, never extend it.
 */
const MAX_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The retention period from `RETENTION_DAYS`: a whole number of days from one
 * to 90. Anything else, a string included, falls back to 90 days: a zero,
 * negative or fractional setting must never make the purge delete everything,
 * and a longer one must never keep rows past the pilot spec's 90 days. The
 * scheduled purge logs when it falls back (worker.ts).
 */
export function retentionDaysOf(value: unknown): number {
  return isRetentionDays(value) ? value : DEFAULT_RETENTION_DAYS;
}

/** Whether `RETENTION_DAYS` holds a usable value, so the purge can log when it does not. */
export function isRetentionDays(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_RETENTION_DAYS
  );
}

/**
 * Deletes every row received more than `retentionDays` before `now`, and the
 * daily counts of every UTC day before `now`'s, which the caps no longer
 * need. Logs one line with both counts and nothing from any row. A row
 * received exactly at the cutoff is kept. Resolves to the rows deleted.
 */
export async function purgeExpired(
  store: ObservationStore,
  now: Date,
  retentionDays: number,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  const purged = await store.purgeBefore(cutoff);
  const countsPurged = await store.purgeCountsBefore(dayOf(now.toISOString()));
  console.log(JSON.stringify({ purged, countsPurged }));
  return purged;
}
