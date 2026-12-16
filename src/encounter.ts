import type { Observation, ObservedRequest, SessionIdFact, StoredString } from "./observation.ts";

/**
 * What a legacy request's tool text says about its session: whether the
 * client echoed the id the probe minted, the initialize row it joins, and what
 * else the client did in that session. Built when the tool is called, from
 * rows that were each written once; nothing here is stored.
 */
export type EncounterView = {
  sessionId: SessionIdFact;
  /** The session's initialize row, or `null` when the request could not be joined to one. */
  initialize: Observation | null;
  sentInitialized: boolean;
  /** Each request's JSON-RPC method in arrival order, or its HTTP method when it had no body. */
  methods: StoredString[];
};

/**
 * The encounter as the current request sees it. `rows` are the rows already
 * stored for its encounter id (none when the request carried no minted id);
 * the current request is not stored yet, so it is added at the end of the
 * method sequence.
 */
export function encounterViewOf(
  observed: ObservedRequest,
  rows: readonly Observation[],
): EncounterView {
  // ISO 8601 timestamps sort by plain string comparison.
  const ordered = rows.toSorted((first, second) =>
    first.receivedAt < second.receivedAt ? -1 : first.receivedAt > second.receivedAt ? 1 : 0,
  );
  const steps = [...ordered, observed];
  return {
    sessionId: observed.headers.sessionId,
    // The initialize whose reply minted the id: only that row has a negotiated
    // version, so a later failed initialize that echoes the id cannot replace it.
    initialize:
      ordered.findLast(
        (row) => row.method === "initialize" && typeof row.reply.negotiatedRevision === "string",
      ) ?? null,
    sentInitialized: steps.some((row) => row.method === "notifications/initialized"),
    methods: steps.map(stepOf),
  };
}

/** A request's JSON-RPC method as stored, or its HTTP method when it had no body to name one. */
function stepOf(row: ObservedRequest): StoredString {
  return row.method === null ? row.httpMethod : row.method;
}
