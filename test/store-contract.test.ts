import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { createD1Store } from "../src/d1-store.ts";
import { DAILY_CAPS, type DailyCaps } from "../src/limits.ts";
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
    capabilitiesStoredAs: "whole",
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

const implementations: [string, (caps?: DailyCaps) => Promise<ObservationStore>][] = [
  ["in memory", async (caps) => createInMemoryStore(caps)],
  [
    "D1",
    async (caps) => {
      await d1.db.batch([
        d1.db.prepare("DELETE FROM observations"),
        d1.db.prepare("DELETE FROM daily_counts"),
      ]);
      return createD1Store(d1.db, caps);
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

  describe("daily caps", () => {
    const DAY = "2026-12-17";
    const at = (time: string) => `${DAY}T${time}.000Z`;
    const labelled = (label: string | null, time = "09:00:00") =>
      row({ reporterLabel: label, receivedAt: at(time) });

    it("stops storing a label's rows at its daily cap", async () => {
      const capped = await open({ label: 2, global: 10 });
      expect(await capped.add(labelled("label-aaaa"))).toEqual({ outcome: "stored" });
      expect(await capped.add(labelled("label-aaaa"))).toEqual({ outcome: "stored" });
      const refused = labelled("label-aaaa");
      expect(await capped.add(refused)).toEqual({ outcome: "label-cap" });
      // Another label, and a request with none, still store.
      expect(await capped.add(labelled("label-bbbb"))).toEqual({ outcome: "stored" });
      expect(await capped.add(labelled(null))).toEqual({ outcome: "stored" });
      expect(await capped.purgeBefore("2027-01-01T00:00:00.000Z")).toBe(4);
    });

    it("does not count a label's refused rows against the global cap", async () => {
      const capped = await open({ label: 1, global: 2 });
      await capped.add(labelled("label-aaaa"));
      for (let index = 0; index < 5; index += 1) await capped.add(labelled("label-aaaa"));
      expect(await capped.add(labelled(null))).toEqual({ outcome: "stored" });
    });

    it("stops storing every row at the global cap and starts again the next UTC day", async () => {
      const capped = await open({ label: 10, global: 2 });
      await capped.add(labelled("label-aaaa"));
      await capped.add(labelled(null));
      expect(await capped.add(labelled("label-bbbb"))).toEqual({
        outcome: "global-cap",
        alert: true,
      });
      expect(await capped.add(labelled(null))).toEqual({ outcome: "global-cap", alert: false });
      expect(await capped.add(labelled(null, "23:59:59"))).toEqual({
        outcome: "global-cap",
        alert: false,
      });
      expect(
        await capped.add(row({ reporterLabel: null, receivedAt: "2026-12-18T00:00:00.000Z" })),
      ).toEqual({ outcome: "stored" });
      expect(await capped.purgeBefore("2027-01-01T00:00:00.000Z")).toBe(3);
    });

    it("counts nothing for a new label once the global cap is reached", async () => {
      const capped = await open({ label: 5, global: 1 });
      await capped.add(labelled(null));
      for (let index = 0; index < 4; index += 1) {
        expect(await capped.add(labelled(`label-new-${index}`))).toEqual(
          expect.objectContaining({ outcome: "global-cap" }),
        );
      }
      // Only today's global count exists, so the purge deletes exactly one count.
      expect(await capped.purgeCountsBefore("2026-12-18")).toBe(1);
    });

    it("reports a label at its cap as label-capped even when the global cap is reached too", async () => {
      const capped = await open({ label: 1, global: 1 });
      await capped.add(labelled("label-aaaa"));
      expect(await capped.add(labelled("label-aaaa"))).toEqual({ outcome: "label-cap" });
      expect(await capped.add(labelled("label-bbbb"))).toEqual({
        outcome: "global-cap",
        alert: true,
      });
    });

    it("stores nothing with caps of 0, and alerts once", async () => {
      const closed = await open({ label: 0, global: 0 });
      expect(await closed.add(labelled("label-aaaa"))).toEqual({ outcome: "label-cap" });
      expect(await closed.add(labelled(null))).toEqual({ outcome: "global-cap", alert: true });
      expect(await closed.add(labelled(null))).toEqual({ outcome: "global-cap", alert: false });
      expect(await closed.purgeBefore("2027-01-01T00:00:00.000Z")).toBe(0);
    });

    it("deletes the counts of earlier days and keeps today's", async () => {
      const capped = await open({ label: 1, global: 10 });
      await capped.add(
        row({ reporterLabel: "label-aaaa", receivedAt: "2026-12-16T09:00:00.000Z" }),
      );
      await capped.add(labelled("label-aaaa"));
      expect(await capped.purgeCountsBefore(DAY)).toBeGreaterThan(0);
      // Today's label count survived, so the label is still at its cap today.
      expect(await capped.add(labelled("label-aaaa"))).toEqual({ outcome: "label-cap" });
      expect(await capped.purgeCountsBefore(DAY)).toBe(0);
    });

    it("uses the pilot spec's caps by default", () => {
      expect(DAILY_CAPS).toEqual({ label: 500, global: 7_000 });
    });
  });

  describe("forgetting", () => {
    const labelled = (label: string | null, receivedAt = "2026-12-17T00:30:00.000Z") =>
      row({ reporterLabel: label, encounterId: "f1", receivedAt });

    it("deletes one observation by its id, and only once", async () => {
      const [gone, kept] = [labelled(null), labelled(null)];
      await store.add(gone);
      await store.add(kept);
      expect(await store.forgetObservation(gone.observationId)).toBe(1);
      expect(await store.getEncounter("f1")).toEqual([kept]);
      expect(await store.forgetObservation(gone.observationId)).toBe(0);
    });

    it("deletes every row of a label, whatever its age, and no other label's", async () => {
      const kept = [labelled("label-bbbb"), labelled(null)];
      await store.add(labelled("label-aaaa", "2026-10-01T00:00:00.000Z"));
      for (const other of kept) await store.add(other);
      await store.add(labelled("label-aaaa"));
      expect(await store.forgetLabel("label-aaaa")).toBe(2);
      expect(await store.getEncounter("f1")).toEqual(kept);
      expect(await store.forgetLabel("label-aaaa")).toBe(0);
    });

    it("forgets a label's daily count with its rows", async () => {
      const capped = await open({ label: 1, global: 4 });
      // Before the 03:17 purge, yesterday's counts are still there.
      await capped.add(labelled("label-aaaa", "2026-12-16T23:00:00.000Z"));
      await capped.add(labelled("label-aaaa"));
      await capped.add(labelled("label-bbbb"));
      expect(await capped.forgetLabel("label-aaaa")).toBe(2);
      expect(await capped.add(labelled("label-bbbb"))).toEqual({ outcome: "label-cap" });
      // Left: two days' global counts and label-bbbb's.
      expect(await capped.purgeCountsBefore("2026-12-18")).toBe(3);
    });

    it("forgets a label's daily count even when its rows were already deleted by id", async () => {
      const only = labelled("label-aaaa");
      await store.add(only);
      await store.forgetObservation(only.observationId);
      expect(await store.forgetLabel("label-aaaa")).toBe(0);
      expect(await store.purgeCountsBefore("2026-12-18")).toBe(1);
    });

    it("forgets a label's counts from every day, as after a missed purge, and no other scope's", async () => {
      for (const day of ["2026-12-01", "2026-12-14", "2026-12-15", "2026-12-17"]) {
        await store.add(labelled("label-aaaa", `${day}T09:00:00.000Z`));
      }
      await store.add(labelled("label-bbbb", "2026-12-14T10:00:00.000Z"));
      expect(await store.forgetLabel("label-aaaa")).toBe(4);
      // Left: four days' global counts and label-bbbb's one.
      expect(await store.purgeCountsBefore("2026-12-18")).toBe(5);
    });

    it("keeps the global count, so forgetting never reopens a full day", async () => {
      const capped = await open({ label: 5, global: 1 });
      await capped.add(labelled("label-aaaa"));
      await capped.forgetLabel("label-aaaa");
      expect(await capped.add(labelled("label-aaaa"))).toEqual({
        outcome: "global-cap",
        alert: true,
      });
    });
  });
});
