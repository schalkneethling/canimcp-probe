import type { Observation } from "../observation.ts";

/**
 * One legacy session, or one modern request (pilot spec, schema). `opening` is
 * the row that declares the client: the session's initialize, or the modern
 * request itself. `rows` holds every request in the encounter, that one
 * included.
 */
export type Encounter = {
  kind: "session" | "modern-request";
  opening: Observation;
  rows: readonly Observation[];
};

/**
 * Groups rows into encounters. A row that no declaration can be tied to is in
 * no encounter, so the report does not count it: a legacy request that sent no
 * session id the probe issued, a session whose initialize row is gone, an
 * initialize that failed, and a request refused before the SDK routed it.
 */
export function encountersOf(rows: readonly Observation[]): Encounter[] {
  const encounters: Encounter[] = [];
  const sessionRows = new Map<string, Observation[]>();
  for (const row of rows) {
    if (row.classification.kind === "modern") {
      // Also when it sent a session id: a modern request declares itself.
      encounters.push({ kind: "modern-request", opening: row, rows: [row] });
    } else if (row.encounterId !== null) {
      const session = sessionRows.get(row.encounterId);
      if (session === undefined) sessionRows.set(row.encounterId, [row]);
      else session.push(row);
    } else if (opensSession(row)) {
      // The probe issued no session id, so no later request can be tied to it.
      encounters.push({ kind: "session", opening: row, rows: [row] });
    }
  }
  for (const session of sessionRows.values()) {
    const opening = session.find(opensSession);
    if (opening !== undefined) encounters.push({ kind: "session", opening, rows: session });
  }
  return encounters;
}

/**
 * An initialize that succeeded, which is what a negotiated revision means
 * (ProbeReply). A batch can hold one too, but its row declares nothing.
 */
const opensSession = ({ classification, reply }: Observation) =>
  classification.kind === "legacy" &&
  classification.reason === "initialize" &&
  reply.negotiatedRevision !== null;

/** The refusals for a body with no envelope, from classifyRequestBody in @modelcontextprotocol/server 2.3.1. */
const NO_ENVELOPE_CELLS: ReadonlySet<string> = new Set([
  "initialize-with-modern-header",
  "modern-header-without-claim",
]);

const FALLBACK_WINDOW_MS = 60_000;

/**
 * Tells whether a session began within 60 seconds after the probe refused a
 * modern request from the same reporter label. Without a label nothing ties
 * the two together, so the answer is false, which the report gives as
 * "unknown".
 */
export function fallbackDetector(rows: readonly Observation[]): (encounter: Encounter) => boolean {
  const refusedAt = new Map<string, number[]>();
  for (const row of rows) {
    if (row.reporterLabel === null || !isRefusedModernRequest(row)) continue;
    const times = refusedAt.get(row.reporterLabel) ?? [];
    times.push(Date.parse(row.receivedAt));
    refusedAt.set(row.reporterLabel, times);
  }
  return ({ kind, opening }) => {
    if (kind !== "session" || opening.reporterLabel === null) return false;
    const openedAt = Date.parse(opening.receivedAt);
    return (refusedAt.get(opening.reporterLabel) ?? []).some(
      (time) => time <= openedAt && openedAt - time <= FALLBACK_WINDOW_MS,
    );
  };
}

/**
 * A modern request the probe did not serve: the classifier refused its
 * envelope or a header that disagrees with it, or the SDK answered 400 after
 * classifying it (ADR-0001, evidence 7), as it does with -32022 for a revision
 * it does not speak. Two other refusals do not count: a body that is not
 * JSON-RPC, which claims no era, and a body with no envelope under a modern
 * version header, which a legacy client with a wrong header sends too.
 */
function isRefusedModernRequest({ classification, reply }: Observation): boolean {
  if (classification.kind === "modern") return reply.status === 400;
  return (
    classification.kind === "reject" &&
    (classification.rung === "envelope" || classification.rung === "era-classification") &&
    !NO_ENVELOPE_CELLS.has(classification.cell)
  );
}
