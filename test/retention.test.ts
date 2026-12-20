import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Observation } from "../src/observation.ts";
import { purgeExpired, retentionDaysOf } from "../src/retention.ts";
import { createInMemoryStore } from "../src/store.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-17T03:17:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

afterEach(() => {
  vi.restoreAllMocks();
});

describe("retentionDaysOf", () => {
  it("reads a whole number of days", () => {
    expect(retentionDaysOf(90)).toBe(90);
    expect(retentionDaysOf(30)).toBe(30);
    expect(retentionDaysOf(1)).toBe(1);
    expect(retentionDaysOf(89)).toBe(89);
  });

  it.each([
    [0],
    [-5],
    [1.5],
    ["30"],
    [91],
    [3650],
    [1e9],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [undefined],
    [null],
  ])(
    "falls back to the pilot spec's 90 days for %s, so a bad setting never purges everything",
    (value) => {
      expect(retentionDaysOf(value)).toBe(90);
    },
  );
});

describe("purgeExpired", () => {
  it("deletes the 91-day-old row, keeps the 89-day-old one, and logs one line with the count only", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = createInMemoryStore();
    const sentinel = "row-content-that-must-not-be-logged";
    const base = {
      reporterLabel: sentinel,
      encounterId: "e1",
    } as Partial<Observation>;
    await store.add({ ...sampleRow(), ...base, receivedAt: daysAgo(91) });
    await store.add({ ...sampleRow(), ...base, receivedAt: daysAgo(89) });

    const purged = await purgeExpired(store, NOW, 90);

    expect(purged).toBe(1);
    expect(store.rows().map((row) => row.receivedAt)).toEqual([daysAgo(89)]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ purged: 1, countsPurged: 4 })]]);
  });

  it("deletes the daily counts of every UTC day before today and keeps today's", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const store = createInMemoryStore({ label: 1, global: 10 });
    const labelled = (receivedAt: string) => ({
      ...sampleRow(),
      reporterLabel: "label-aaaa",
      receivedAt,
    });
    await store.add(labelled("2026-12-16T23:59:59.999Z"));
    await store.add(labelled("2026-12-17T00:00:00.000Z"));

    await purgeExpired(store, NOW, 90);

    // Yesterday's label and global counts went; today's label count is still at its cap.
    expect(await store.purgeCountsBefore("2026-12-17")).toBe(0);
    expect(await store.add(labelled("2026-12-17T09:00:00.000Z"))).toEqual({
      outcome: "label-cap",
    });
  });

  it("keeps a row received exactly at the cutoff", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const store = createInMemoryStore();
    await store.add({ ...sampleRow(), receivedAt: daysAgo(90) });
    expect(await purgeExpired(store, NOW, 90)).toBe(0);
    expect(store.rows()).toHaveLength(1);
  });
});

/** A minimal stored row; the purge reads only `receivedAt`. */
function sampleRow(): Observation {
  return {
    observationId: crypto.randomUUID(),
    receivedAt: NOW.toISOString(),
    reporterLabel: null,
    httpMethod: "POST",
    accept: "both",
    origin: "absent",
    headers: {
      protocolVersion: { present: false, matchesBody: null },
      method: { present: false, matchesBody: null },
      name: { present: false, matchesBody: null },
      sessionId: "absent",
    },
    encounterId: null,
    method: "tools/list",
    protocolRevision: null,
    era: null,
    clientInfo: null,
    capabilities: null,
    capabilitiesStoredAs: null,
    shapeId: null,
    classification: { kind: "legacy", reason: "no-claim" },
    reply: { status: 200, errorCode: null, negotiatedRevision: null },
  };
}
