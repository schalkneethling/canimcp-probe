import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { createD1Store } from "../src/d1-store.ts";
import type { Observation } from "../src/observation.ts";
import { createInMemoryStore, type ObservationStore } from "../src/store.ts";
import { openLocalD1, type LocalD1 } from "./d1.ts";

/** A stored row with every kind of value a column can hold. */
function row(changes: Partial<Observation> = {}): Observation {
  return {
    observationId: crypto.randomUUID(),
    receivedAt: "2026-12-14T09:30:00.000Z",
    reporterLabel: null,
    httpMethod: "POST",
    accept: "both",
    origin: "absent",
    headers: {
      protocolVersion: { present: true, matchesBody: true },
      method: { present: false, matchesBody: null },
      name: { present: true, matchesBody: false },
      sessionId: "minted",
    },
    encounterId: null,
    method: "tools/call",
    protocolRevision: "2025-06-18",
    era: "legacy",
    clientInfo: { name: { _truncated: true }, version: null, title: "" },
    capabilities: { roots: { listChanged: true }, experimental: { nested: [1, "two", null] } },
    capabilitiesStoredAs: "verbatim",
    shapeId: "0123456789abcdef",
    classification: { kind: "legacy", reason: "no-claim" },
    reply: { status: 200, errorCode: null, negotiatedRevision: null },
    ...changes,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-17T03:17:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

let d1: LocalD1;
beforeAll(async () => {
  d1 = await openLocalD1();
}, 60_000);
afterAll(async () => {
  await d1.dispose();
});

const implementations: [string, () => Promise<ObservationStore>][] = [
  ["in memory", async () => createInMemoryStore()],
  [
    "D1",
    async () => {
      await d1.db.prepare("DELETE FROM observations").run();
      return createD1Store(d1.db);
    },
  ],
];

describe.each(implementations)("the %s store", (_name, open) => {
  let store: ObservationStore;
  beforeEach(async () => {
    store = await open();
  });

  it("returns a row from getEncounter as soon as add resolves", async () => {
    const stored = row({ encounterId: "e1" });
    await store.add(stored);
    expect(await store.getEncounter("e1")).toEqual([stored]);
  });

  it("keeps every value as it was added: strings, nulls, markers and nested capabilities", async () => {
    const variants = [
      row({ encounterId: "e2" }),
      row({
        encounterId: "e2",
        receivedAt: "2026-12-14T09:30:01.000Z",
        reporterLabel: "my_label-01",
        method: { _type: "number" },
        protocolRevision: null,
        era: null,
        clientInfo: null,
        capabilities: null,
        capabilitiesStoredAs: null,
        shapeId: null,
        classification: {
          kind: "reject",
          rung: "envelope",
          cell: "x",
          code: -32600,
          httpStatus: 400,
        },
        reply: { status: 400, errorCode: -32600, negotiatedRevision: { _truncated: true } },
      }),
      row({
        encounterId: "e2",
        receivedAt: "2026-12-14T09:30:02.000Z",
        capabilities: { _truncated: true, keys: ["roots"], keys_complete: false },
        capabilitiesStoredAs: "key-list",
        classification: { kind: "modern", messageKind: "notification", era: "legacy" },
      }),
    ];
    for (const variant of variants) await store.add(variant);
    expect(await store.getEncounter("e2")).toEqual(variants);
  });

  it("returns only the encounter asked for, in the order the requests arrived", async () => {
    const first = row({ encounterId: "e3", receivedAt: "2026-12-14T09:30:00.000Z" });
    const second = row({ encounterId: "e3", receivedAt: "2026-12-14T09:30:05.000Z" });
    await store.add(second);
    await store.add(row({ encounterId: "other" }));
    await store.add(row({ encounterId: null }));
    await store.add(first);
    expect(await store.getEncounter("e3")).toEqual([first, second]);
    expect(await store.getEncounter("missing")).toEqual([]);
  });

  it("sorts rows received out of order, and keeps insertion order for rows that share a time", async () => {
    const at = (second: number) => `2026-12-14T09:30:0${second}.000Z`;
    const third = row({ encounterId: "e5", receivedAt: at(3) });
    const first = row({ encounterId: "e5", receivedAt: at(1) });
    const tiedA = row({ encounterId: "e5", receivedAt: at(2) });
    const tiedB = row({ encounterId: "e5", receivedAt: at(2) });
    for (const stored of [third, tiedA, first, tiedB]) await store.add(stored);
    expect(await store.getEncounter("e5")).toEqual([first, tiedA, tiedB, third]);
  });

  it("purges rows received before the cutoff and keeps the rest", async () => {
    const old = row({ encounterId: "e4", receivedAt: daysAgo(91) });
    const recent = row({ encounterId: "e4", receivedAt: daysAgo(89) });
    await store.add(old);
    await store.add(recent);
    expect(await store.purgeBefore(daysAgo(90))).toBe(1);
    expect(await store.getEncounter("e4")).toEqual([recent]);
    expect(await store.purgeBefore(daysAgo(90))).toBe(0);
  });

  it("keeps a row received exactly at the cutoff", async () => {
    const boundary = row({ encounterId: "e6", receivedAt: daysAgo(90) });
    await store.add(boundary);
    expect(await store.purgeBefore(daysAgo(90))).toBe(0);
    expect(await store.getEncounter("e6")).toEqual([boundary]);
  });
});
