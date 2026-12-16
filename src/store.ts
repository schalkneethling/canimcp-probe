import type { Observation } from "./observation.ts";

/**
 * Where rows go. Rows are written once and never updated, so the store has
 * `add` and a read, and no way to change a row. Issue #7 adds a D1
 * implementation of the same type.
 */
export type ObservationStore = {
  add(observation: Observation): Promise<void>;
  /**
   * Every row of one legacy encounter. Once `add` has resolved, its row must
   * be returned here: the probe waits for the initialize row's `add` before
   * sending the minted session id, so the session's later requests can join
   * it. Other rows are written after their reply and may arrive late.
   */
  getEncounter(encounterId: string): Promise<readonly Observation[]>;
};

/**
 * Keeps rows in memory, for tests and for local development until D1 arrives
 * in issue #7. Each Worker isolate has its own, so nothing here survives a
 * restart or is shared between isolates.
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
      return rows.filter((row) => row.encounterId === encounterId);
    },
    rows: () => rows,
  };
}
