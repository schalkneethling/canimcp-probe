import type { ObservationStore } from "./store.ts";

/** How long rows are kept when `RETENTION_DAYS` is not usable (pilot spec, section 6). */
const DEFAULT_RETENTION_DAYS = 90;

/** Ten years. A longer period is treated as a mistake, and past about 100,000 days the cutoff is not a valid date. */
const MAX_RETENTION_DAYS = 3650;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The retention period from `RETENTION_DAYS`: a whole number of days from one
 * to 3650. Anything else, a string included, falls back to 90 days, because a
 * zero, negative or fractional setting must never make the purge delete
 * everything. The scheduled purge logs when it falls back (worker.ts).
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
 * Deletes every row received more than `retentionDays` before `now`, and logs
 * one line with the count and nothing from any row. A row received exactly
 * at the cutoff is kept.
 */
export async function purgeExpired(
  store: ObservationStore,
  now: Date,
  retentionDays: number,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  const purged = await store.purgeBefore(cutoff);
  console.log(JSON.stringify({ purged }));
  return purged;
}
