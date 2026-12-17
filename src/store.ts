import type { Observation } from "./observation.ts";

/**
 * Where rows go. Rows are written once and never updated, so the store has
 * `add`, a read and the retention purge, and no way to change a row. The
 * Worker uses the D1 implementation (d1-store.ts); tests use both.
 */
export type ObservationStore = {
  add(observation: Observation): Promise<void>;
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
};

/**
 * Keeps rows in memory, for tests. Each Worker isolate would have its own, so
 * nothing here survives a restart or is shared between isolates.
 */
export function createInMemoryStore(): ObservationStore & {
  rows(): readonly Observation[];
} {
  const rows: Observation[] = [];
  return {
    async add(observation) {
      // A JSON round trip, as a database column would hold it. structuredClone
      // overflows the stack on capabilities nested thousands deep.
      rows.push(JSON.parse(JSON.stringify(observation)) as Observation);
    },
    async getEncounter(encounterId) {
      // toSorted is stable, so rows that share a receivedAt keep insertion order.
      return rows
        .filter((row) => row.encounterId === encounterId)
        .toSorted((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
    },
    async purgeBefore(cutoff) {
      const kept = rows.filter((row) => row.receivedAt >= cutoff);
      const purged = rows.length - kept.length;
      rows.splice(0, rows.length, ...kept);
      return purged;
    },
    rows: () => rows,
  };
}
