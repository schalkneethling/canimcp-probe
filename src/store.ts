import { DAILY_CAPS, dayOf, type DailyCaps } from "./limits.ts";
import type { Observation } from "./observation.ts";

/**
 * What `add` did with a row. A row past a daily cap is not stored, and the
 * probe still answers the client. `alert` is true for exactly one refused
 * row a UTC day: the first one the global cap stops.
 */
export type AddOutcome =
  | { outcome: "stored" }
  | { outcome: "label-cap" }
  | { outcome: "global-cap"; alert: boolean };

/**
 * Where rows go. Rows are written once and never updated, so the store has
 * `add`, a read, the retention purge and the deletions /forget makes, and no
 * way to change a row. The
 * Worker uses the D1 implementation (d1-store.ts); tests use both.
 */
export type ObservationStore = {
  /**
   * Stores the row unless its reporter label or the whole probe has reached
   * its daily cap for the row's UTC day. Checking the caps, counting the row
   * and storing it happen together, so concurrent requests cannot pass a cap.
   */
  add(observation: Observation): Promise<AddOutcome>;
  /**
   * Every row of one legacy encounter, oldest `receivedAt` first, and in
   * insertion order when two rows share it. Once `add` has resolved, its row
   * must be returned here: the probe waits for the initialize row's `add`
   * before sending the minted session id, so the session's later requests can
   * join it. Other rows may arrive late, because most are written after their
   * reply is sent.
   */
  getEncounter(encounterId: string): Promise<readonly Observation[]>;
  /**
   * Deletes every row received before `cutoff` (an ISO 8601 time in UTC) and
   * resolves to how many it deleted.
   */
  purgeBefore(cutoff: string): Promise<number>;
  /**
   * Deletes the daily counts of every UTC day before `day` (YYYY-MM-DD) and
   * resolves to how many it deleted. A label's count is about that label, so
   * it is kept only while it is needed.
   */
  purgeCountsBefore(day: string): Promise<number>;
  /** Deletes the row with this observation id and resolves to how many rows went: 1 or 0. */
  forgetObservation(observationId: string): Promise<number>;
  /**
   * Deletes every row of a reporter label and resolves to how many rows went.
   * It also deletes the label's daily counts, whatever their day, because a
   * count holds the label and a missed purge can leave old ones. That restarts
   * the label's cap, which costs nothing: a new label starts at zero too, and
   * the global counts stay. A row still being written can land afterwards.
   */
  forgetLabel(label: string): Promise<number>;
};

/**
 * Keeps rows in memory, for tests. Each Worker isolate would have its own, so
 * nothing here survives a restart or is shared between isolates.
 */
export function createInMemoryStore(caps: DailyCaps = DAILY_CAPS): ObservationStore & {
  rows(): readonly Observation[];
} {
  const rows: Observation[] = [];
  /** One entry per UTC day and scope, as daily_counts holds them, keyed `day scope`. */
  const counts = new Map<string, { day: string; count: number; alerted: boolean }>();
  /** The day's count for a scope, created only when it is first changed, as in D1. */
  const countOf = (day: string, scope: string) => {
    const key = `${day} ${scope}`;
    const entry = counts.get(key) ?? { day, count: 0, alerted: false };
    return { entry, save: () => counts.set(key, entry) };
  };
  /** Deletes the rows that match and returns how many there were. */
  const removeWhere = (matches: (row: Observation) => boolean) => {
    const kept = rows.filter((row) => !matches(row));
    const removed = rows.length - kept.length;
    rows.splice(0, rows.length, ...kept);
    return removed;
  };
  return {
    async add(observation) {
      const day = dayOf(observation.receivedAt);
      const label =
        observation.reporterLabel === null
          ? null
          : countOf(day, `label:${observation.reporterLabel}`);
      if (label !== null && label.entry.count >= caps.label) return { outcome: "label-cap" };
      const global = countOf(day, "global");
      if (global.entry.count >= caps.global) {
        const alert = !global.entry.alerted;
        global.entry.alerted = true;
        global.save();
        return { outcome: "global-cap", alert };
      }
      if (label !== null) {
        label.entry.count += 1;
        label.save();
      }
      global.entry.count += 1;
      global.save();
      // A JSON round trip, as a database column would hold it. structuredClone
      // overflows the stack on capabilities nested thousands deep.
      rows.push(JSON.parse(JSON.stringify(observation)) as Observation);
      return { outcome: "stored" };
    },
    async getEncounter(encounterId) {
      // toSorted is stable, so rows that share a receivedAt keep insertion order.
      return rows
        .filter((row) => row.encounterId === encounterId)
        .toSorted((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
    },
    async purgeBefore(cutoff) {
      return removeWhere((row) => row.receivedAt < cutoff);
    },
    async purgeCountsBefore(day) {
      let purged = 0;
      for (const [key, entry] of counts) {
        if (entry.day < day) {
          counts.delete(key);
          purged += 1;
        }
      }
      return purged;
    },
    async forgetObservation(observationId) {
      return removeWhere((row) => row.observationId === observationId);
    },
    async forgetLabel(label) {
      for (const [key, { day }] of counts) {
        if (key === `${day} label:${label}`) counts.delete(key);
      }
      return removeWhere((row) => row.reporterLabel === label);
    },
    rows: () => rows,
  };
}
