import { describe, expect, it } from "vite-plus/test";
import { encounterViewOf } from "../src/encounter.ts";
import type { Observation, ObservedRequest } from "../src/observation.ts";

const base = {
  observationId: "id",
  reporterLabel: null,
  httpMethod: "POST",
  accept: "both",
  origin: "absent",
  headers: {
    protocolVersion: { present: false, matchesBody: null },
    method: { present: false, matchesBody: null },
    name: { present: false, matchesBody: null },
    sessionId: "minted",
  },
  encounterId: "00112233445566778899aabbccddeeff",
  protocolRevision: null,
  era: "legacy",
  clientInfo: null,
  capabilities: null,
  capabilitiesStoredAs: null,
  shapeId: null,
  classification: { kind: "legacy", reason: "no-claim" },
} satisfies Omit<ObservedRequest, "receivedAt" | "method">;

function row(receivedAt: string, method: string, negotiatedRevision: string | null = null) {
  return {
    ...base,
    receivedAt,
    method,
    reply: { status: 200, errorCode: null, negotiatedRevision },
  } satisfies Observation;
}

describe("encounter view", () => {
  it("orders the stored rows by when they were received, not by when they were written", () => {
    const view = encounterViewOf(
      { ...base, receivedAt: "2026-12-14T09:30:03.000Z", method: "tools/call" },
      [
        row("2026-12-14T09:30:02.000Z", "tools/list"),
        row("2026-12-14T09:30:00.000Z", "initialize", "2025-06-18"),
        row("2026-12-14T09:30:01.000Z", "notifications/initialized"),
      ],
    );
    expect(view.methods).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
    expect(view.initialize?.receivedAt).toBe("2026-12-14T09:30:00.000Z");
  });

  it("keeps rows received in the same millisecond in the order the store returned them", () => {
    const at = "2026-12-14T09:30:00.000Z";
    const view = encounterViewOf({ ...base, receivedAt: at, method: "tools/call" }, [
      row(at, "initialize", "2025-06-18"),
      row(at, "notifications/initialized"),
      row(at, "tools/list"),
    ]);
    expect(view.methods).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
  });

  it("places a request that overlapped the current one, and was stored first, by when it arrived", () => {
    const view = encounterViewOf(
      { ...base, receivedAt: "2026-12-14T09:30:01.000Z", method: "tools/call" },
      [
        row("2026-12-14T09:30:00.000Z", "initialize", "2025-06-18"),
        { ...row("2026-12-14T09:30:02.000Z", "GET"), method: null, httpMethod: "GET" },
      ],
    );
    expect(view.methods).toEqual(["initialize", "tools/call", "GET"]);
  });
});
