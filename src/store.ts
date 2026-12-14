import type { Observation } from "./observation.ts";

/**
 * Where rows go. Rows are written once and never updated, so the store needs
 * only `add`. Issue #7 adds a D1 implementation of the same type.
 */
export type ObservationStore = {
  add(observation: Observation): Promise<void>;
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
    rows: () => rows,
  };
}
