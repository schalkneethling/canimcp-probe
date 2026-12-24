import type { Observation, StoredClientInfo } from "../src/observation.ts";

let rows = 0;

type RowOptions = Partial<Observation> & { client?: Partial<StoredClientInfo> };

/** A stored modern tools/list, as an unlabelled claude-code would send it. */
export function modernRow({ client, ...overrides }: RowOptions = {}): Observation {
  rows += 1;
  return {
    observationId: `row-${rows}`,
    receivedAt: "2026-12-20T10:00:00.000Z",
    reporterLabel: null,
    httpMethod: "POST",
    accept: "both",
    origin: "absent",
    headers: {
      protocolVersion: { present: true, matchesBody: true },
      method: { present: true, matchesBody: true },
      name: { present: false, matchesBody: null },
      sessionId: "absent",
    },
    encounterId: null,
    method: "tools/list",
    protocolRevision: "2026-07-28",
    era: "modern",
    clientInfo: { name: "claude-code", version: "2.1.333", title: null, ...client },
    capabilities: {},
    capabilitiesStoredAs: "whole",
    shapeId: "0000000000000000",
    classification: { kind: "modern", messageKind: "request", era: "modern" },
    reply: { status: 200, errorCode: null, negotiatedRevision: null },
    ...overrides,
  };
}

/** The initialize row that opens a legacy session. */
export function initializeRow(encounterId: string | null, overrides: RowOptions = {}): Observation {
  return modernRow({
    encounterId,
    method: "initialize",
    protocolRevision: "2025-11-25",
    era: "legacy",
    headers: {
      protocolVersion: { present: false, matchesBody: null },
      method: { present: false, matchesBody: null },
      name: { present: false, matchesBody: null },
      sessionId: "absent",
    },
    classification: { kind: "legacy", reason: "initialize" },
    reply: { status: 200, errorCode: null, negotiatedRevision: "2025-11-25" },
    ...overrides,
  });
}

/** A later request in a legacy session: it echoes the session id and declares nothing. */
export function sessionRow(
  encounterId: string | null,
  method: string | null,
  overrides: RowOptions = {},
): Observation {
  return {
    ...modernRow({
      encounterId,
      method,
      protocolRevision: null,
      era: "legacy",
      capabilities: null,
      capabilitiesStoredAs: null,
      headers: {
        protocolVersion: { present: true, matchesBody: null },
        method: { present: false, matchesBody: null },
        name: { present: false, matchesBody: null },
        sessionId: "minted",
      },
      classification: { kind: "legacy", reason: "no-claim" },
      ...overrides,
    }),
    clientInfo: null,
  };
}

/** A modern request the probe refused because it does not speak the revision it names. */
export function rejectedModernRow(overrides: RowOptions = {}): Observation {
  return modernRow({
    method: "server/discover",
    protocolRevision: "2027-01-01",
    reply: { status: 400, errorCode: -32022, negotiatedRevision: null },
    ...overrides,
  });
}
