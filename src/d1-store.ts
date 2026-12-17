import type { Observation } from "./observation.ts";
import type { ObservationStore } from "./store.ts";

/**
 * One row of the observations table (migrations/0001_init.sql), as D1 returns
 * it. JSON columns hold JSON text, never SQL NULL, so a StoredString keeps the
 * difference between null, a string and a marker object.
 */
type ObservationRow = {
  observation_id: string;
  received_at: string;
  reporter_label: string | null;
  http_method: string;
  accept: string;
  origin: string;
  headers: string;
  encounter_id: string | null;
  method: string;
  protocol_revision: string;
  era: string | null;
  client_info: string;
  capabilities: string;
  capabilities_stored_as: string | null;
  shape_id: string | null;
  classification: string;
  reply: string;
};

const INSERT = `INSERT INTO observations (
  observation_id, received_at, reporter_label, http_method, accept, origin, headers,
  encounter_id, method, protocol_revision, era, client_info, capabilities,
  capabilities_stored_as, shape_id, classification, reply
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`;

// rowid breaks ties between rows that share a received_at, in insertion order,
// as the in-memory store does.
const SELECT_ENCOUNTER =
  "SELECT * FROM observations WHERE encounter_id = ?1 ORDER BY received_at, rowid";

const DELETE_BEFORE = "DELETE FROM observations WHERE received_at < ?1";

/**
 * The store the Worker uses. Each row is one INSERT, and nothing updates it.
 *
 * `add` resolves once D1 has committed the insert, and the probe reads with
 * plain statements, which go to the primary database, so a row is visible to
 * `getEncounter` as soon as `add` resolves (the contract on ObservationStore).
 * The D1 Sessions API, which can read from a replica, is not used.
 */
export function createD1Store(db: D1Database): ObservationStore {
  return {
    async add(row) {
      await db
        .prepare(INSERT)
        .bind(
          row.observationId,
          row.receivedAt,
          row.reporterLabel,
          row.httpMethod,
          row.accept,
          row.origin,
          JSON.stringify(row.headers),
          row.encounterId,
          JSON.stringify(row.method),
          JSON.stringify(row.protocolRevision),
          row.era,
          JSON.stringify(row.clientInfo),
          // capabilities is `unknown`, and JSON.stringify(undefined) is not
          // JSON text, so a missing value is stored as null.
          JSON.stringify(row.capabilities ?? null),
          row.capabilitiesStoredAs,
          row.shapeId,
          JSON.stringify(row.classification),
          JSON.stringify(row.reply),
        )
        .run();
    },
    async getEncounter(encounterId) {
      const { results } = await db
        .prepare(SELECT_ENCOUNTER)
        .bind(encounterId)
        .all<ObservationRow>();
      return results.map(observationOf);
    },
    async purgeBefore(cutoff) {
      const { meta } = await db.prepare(DELETE_BEFORE).bind(cutoff).run();
      return meta.changes;
    },
  };
}

/**
 * A stored row back as an Observation. The columns were written by `add` from
 * an Observation, so their values are trusted to have its types.
 */
function observationOf(row: ObservationRow): Observation {
  return {
    observationId: row.observation_id,
    receivedAt: row.received_at,
    reporterLabel: row.reporter_label,
    httpMethod: row.http_method,
    accept: row.accept as Observation["accept"],
    origin: row.origin as Observation["origin"],
    headers: JSON.parse(row.headers) as Observation["headers"],
    encounterId: row.encounter_id,
    method: JSON.parse(row.method) as Observation["method"],
    protocolRevision: JSON.parse(row.protocol_revision) as Observation["protocolRevision"],
    era: row.era as Observation["era"],
    clientInfo: JSON.parse(row.client_info) as Observation["clientInfo"],
    capabilities: JSON.parse(row.capabilities) as unknown,
    capabilitiesStoredAs: row.capabilities_stored_as as Observation["capabilitiesStoredAs"],
    shapeId: row.shape_id,
    classification: JSON.parse(row.classification) as Observation["classification"],
    reply: JSON.parse(row.reply) as Observation["reply"],
  };
}
