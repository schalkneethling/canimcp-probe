/**
 * The probe's volume controls (pilot spec, section 4): a rate limiter in front
 * of every request, and two daily caps on stored rows. None of them stores
 * anything about a client the probe would not store anyway.
 */

/** Pilot spec, section 4: rows one reporter label may store in a UTC day. */
export const LABEL_DAILY_CAP = 500;

/**
 * Rows the whole probe may store in a UTC day. One attacker can use it up,
 * with many labels or none, which blocks legitimate observations until
 * 00:00 UTC. So it protects cost, not data quality.
 *
 * It is sized for the Workers Free plan's daily D1 writes, although the probe
 * runs on Workers Paid. A stored row costs D1 writes twice: when it is stored
 * and when the daily purge deletes it, which D1 also counts as rows written.
 * At steady state a day's purge deletes about as many rows as a day stores,
 * so 7,000 rows at 7 + 7 rows each write at most 98,000 of the free plan's
 * 100,000 a day. That does not count /forget, which moves a row's purge cost
 * to the day it is forgotten: forgetting many rows at once can take that day
 * over 100,000.
 */
export const GLOBAL_DAILY_CAP = 7_000;

/**
 * D1 rows one stored request writes: 5 for the observations row and its
 * indexes (migrations/0001_init.sql), 1 for the label's daily count and 1 for
 * the global daily count (migrations/0002_daily_counts.sql). A request with
 * no label writes 6. test/d1-store.test.ts measures it.
 */
export const ROWS_WRITTEN_TO_STORE = 7;

/**
 * D1 rows the daily purge writes, at most, to delete one stored request: 5
 * for the observations row and its indexes, and at most 1 each for its label
 * count and its day's global count, which are shared with the day's other
 * rows. test/d1-store.test.ts measures it.
 */
export const ROWS_WRITTEN_TO_PURGE = 7;

/**
 * The rate limiter's key for a connecting address. An IPv4 address is its own
 * key. An IPv6 address is keyed on its /64 prefix, because one host is
 * commonly given a whole /64 and could otherwise rotate through 2^64
 * addresses. The key is the only place the address goes.
 */
export function addressKeyOf(address: string | null): string {
  if (address === null) return "ip:unknown";
  if (!address.includes(":")) return `ip:${address}`;
  const [head = "", tail] = address.split("::");
  const groupsOf = (part: string) => (part === "" ? [] : part.split(":"));
  const front = groupsOf(head);
  const back = tail === undefined ? [] : groupsOf(tail);
  const groups = [
    ...front,
    ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill("0"),
    ...back,
  ];
  // Leading zeros are dropped, so every spelling of one prefix gives one key.
  const prefix = groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "").toLowerCase());
  return `ip:${prefix.join(":")}::/64`;
}

/**
 * The Workers Free plan's daily D1 write allowance, which resets at 00:00 UTC
 * (ADR-0001, section 11, from the D1 pricing page read 2026-11-12).
 */
export const FREE_PLAN_DAILY_ROWS_WRITTEN = 100_000;

/** The caps a store enforces, so tests can use small ones. */
export type DailyCaps = { label: number; global: number };

export const DAILY_CAPS: DailyCaps = { label: LABEL_DAILY_CAP, global: GLOBAL_DAILY_CAP };

/**
 * The one line raised when the global cap is reached. It is fixed text, so it
 * carries nothing from any request.
 */
export const GLOBAL_CAP_ALERT = "global daily cap reached";

/** The UTC day a row counts towards, from its ISO 8601 `receivedAt`. */
export const dayOf = (receivedAt: string): string => receivedAt.slice(0, 10);

/**
 * The UTC days whose daily counts can still exist at `now`: today, and
 * yesterday until the daily purge has run (retention.ts).
 */
export function unpurgedDays(now: Date): [today: string, yesterday: string] {
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return [dayOf(now.toISOString()), dayOf(yesterday.toISOString())];
}

/**
 * Asks whether a request with this key may go ahead. The Worker wraps the
 * Rate Limiting binding; tests pass a stub.
 */
export type RateLimiter = { allows(key: string): Promise<boolean> };

/**
 * A {@link RateLimiter} over a Rate Limiting binding (ADR-0001, section 10),
 * or `null` when the Worker has none, as in a wrangler environment that does
 * not restate `ratelimits` (bindings are not inherited).
 */
export function rateLimiterOf(binding: RateLimit | undefined): RateLimiter | null {
  if (binding === undefined) return null;
  return {
    allows: async (key) => (await binding.limit({ key })).success,
  };
}
