import type { Observation } from "./observation.ts";
import { DAILY_CAPS, dayOf, type DailyCaps } from "./limits.ts";
import type { ObservationStore } from "./store.ts";

/**
 * One row of the observations table (migrations/0001_init.sql), as D1 returns
 * it. JSON columns hold JSON text, never SQL NULL, so a StoredString keeps the
 * difference between null, a string and a marker object.
 */
export type ObservationRow = {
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

/*
 * Storing a row is one D1 batch, which runs as one transaction
 * (migrations/0002_daily_counts.sql), and every statement in it is bound to
 * ?1 the UTC day, ?2 the reporter label (NULL for none), ?3 the observation id,
 * ?4 the label cap and ?5 the global cap. The label is checked first, then the
 * whole probe, as the in-memory store does:
 *
 *   COUNT_LABEL    counts the row against its label, if both counts are under their caps
 *   COUNT_GLOBAL   counts it against the day, if its label count admitted it
 *   INSERT         stores it, if the global count admitted it
 *   MARK_ALERTED   marks the day alerted, the first time the global cap refuses a row
 *   OUTCOME        reads whether the label was at its cap, which writes nothing
 *
 * A count "admits" a row by setting `admitted` to the row's id. Nothing is
 * written for a row a cap refuses, except the one alert mark a day, so the
 * global cap bounds the rows written however many labels a client invents.
 *
 * Each count is an INSERT ... SELECT ... WHERE, so a first row for a day is
 * not counted when a cap is 0. The WHERE also keeps SQLite from reading
 * ON CONFLICT as a join constraint (SQLite's "upsert" page, "Parsing
 * Ambiguity").
 */

/** The day's count for a scope, or 0 before its first row. */
const countIn = (scope: string) =>
  `COALESCE((SELECT count FROM daily_counts WHERE day = ?1 AND scope = ${scope}), 0)`;

const LABEL_AT_CAP = `(?2 IS NOT NULL AND ${countIn("'label:' || ?2")} >= ?4)`;

const GLOBAL_UNDER_CAP = `${countIn("'global'")} < ?5`;

/** Whether the label count admitted the row; true for a row with no label. */
const LABEL_ADMITTED = `(?2 IS NULL OR EXISTS (
  SELECT 1 FROM daily_counts WHERE day = ?1 AND scope = 'label:' || ?2 AND admitted = ?3))`;

/** Whether the global count admitted the row. */
const GLOBAL_ADMITTED = `EXISTS (
  SELECT 1 FROM daily_counts WHERE day = ?1 AND scope = 'global' AND admitted = ?3)`;

const COUNT_LABEL = `INSERT INTO daily_counts (day, scope, count, admitted)
  SELECT ?1, 'label:' || ?2, 1, ?3 WHERE ?2 IS NOT NULL AND ?4 > 0 AND ${GLOBAL_UNDER_CAP}
  ON CONFLICT (day, scope) DO UPDATE SET count = count + 1, admitted = excluded.admitted
  WHERE count < ?4 AND ${GLOBAL_UNDER_CAP}`;

const COUNT_GLOBAL = `INSERT INTO daily_counts (day, scope, count, admitted)
  SELECT ?1, 'global', 1, ?3 WHERE ?5 > 0 AND ${LABEL_ADMITTED}
  ON CONFLICT (day, scope) DO UPDATE SET count = count + 1, admitted = excluded.admitted
  WHERE count < ?5`;

const MARK_ALERTED = `INSERT INTO daily_counts (day, scope, count, admitted, alerted)
  SELECT ?1, 'global', 0, '', 1 WHERE NOT ${LABEL_AT_CAP} AND NOT ${GLOBAL_ADMITTED}
  ON CONFLICT (day, scope) DO UPDATE SET alerted = 1 WHERE alerted = 0`;

const OUTCOME = `SELECT ${LABEL_AT_CAP} AS label_at_cap`;

const INSERT = `INSERT INTO observations (
  observation_id, received_at, reporter_label, http_method, accept, origin, headers,
  encounter_id, method, protocol_revision, era, client_info, capabilities,
  capabilities_stored_as, shape_id, classification, reply
) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17
  WHERE EXISTS (
    SELECT 1 FROM daily_counts WHERE day = ?18 AND scope = 'global' AND admitted = ?1)`;

// rowid breaks ties between rows that share a received_at, in insertion order,
// as the in-memory store does.
const SELECT_ENCOUNTER =
  "SELECT * FROM observations WHERE encounter_id = ?1 ORDER BY received_at, rowid";

const DELETE_BEFORE = "DELETE FROM observations WHERE received_at < ?1";

const DELETE_COUNTS_BEFORE = "DELETE FROM daily_counts WHERE day < ?1";

const FORGET_OBSERVATION = "DELETE FROM observations WHERE observation_id = ?1";

const FORGET_LABEL = "DELETE FROM observations WHERE reporter_label = ?1";

/**
 * Deletes a label's count from every day, without scanning every count. The
 * key is (day, scope), so `days` first steps from each day to the next with
 * one key lookup, and the DELETE then looks the scope up in each. The last
 * step is NULL, which matches no day.
 */
const FORGET_LABEL_COUNTS = `WITH RECURSIVE days(day) AS (
    SELECT min(day) FROM daily_counts
    UNION ALL
    SELECT (SELECT min(day) FROM daily_counts WHERE day > days.day)
    FROM days WHERE days.day IS NOT NULL
  )
  DELETE FROM daily_counts
  WHERE day IN (SELECT day FROM days) AND scope = 'label:' || ?1`;

/**
 * The store the Worker uses. Each row is one INSERT, and nothing updates it;
 * the daily counts beside it are updated as rows are stored.
 *
 * `add` resolves once D1 has committed the insert, and the probe reads with
 * plain statements, which go to the primary database, so a row is visible to
 * `getEncounter` as soon as `add` resolves (the contract on ObservationStore).
 * The D1 Sessions API, which can read from a replica, is not used.
 */
export function createD1Store(db: D1Database, caps: DailyCaps = DAILY_CAPS): ObservationStore {
  return {
    async add(row) {
      const day = dayOf(row.receivedAt);
      const counted = [day, row.reporterLabel, row.observationId, caps.label, caps.global];
      // D1 refuses more values than a statement's highest ?N, so each
      // statement gets the values up to the last one it uses.
      const statement = (sql: string, uses: number) =>
        db.prepare(sql).bind(...counted.slice(0, uses));
      const insert = db.prepare(INSERT).bind(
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
        day,
      );
      const [, , inserted, alerted, outcome] = await db.batch<{ label_at_cap: number }>([
        statement(COUNT_LABEL, 5),
        statement(COUNT_GLOBAL, 5),
        insert,
        statement(MARK_ALERTED, 4),
        statement(OUTCOME, 4),
      ]);
      if (inserted?.meta.changes === 1) return { outcome: "stored" };
      if (outcome?.results[0]?.label_at_cap === 1) return { outcome: "label-cap" };
      return { outcome: "global-cap", alert: alerted?.meta.changes === 1 };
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
    async purgeCountsBefore(day) {
      const { meta } = await db.prepare(DELETE_COUNTS_BEFORE).bind(day).run();
      return meta.changes;
    },
    async forgetObservation(observationId) {
      const { meta } = await db.prepare(FORGET_OBSERVATION).bind(observationId).run();
      return meta.changes;
    },
    async forgetLabel(label) {
      // One batch, so the rows and the counts go together or not at all.
      const [rows] = await db.batch([
        db.prepare(FORGET_LABEL).bind(label),
        db.prepare(FORGET_LABEL_COUNTS).bind(label),
      ]);
      return rows?.meta.changes ?? 0;
    },
  };
}

/**
 * A stored row back as an Observation. The columns were written by `add` from
 * an Observation, so their values are trusted to have its types.
 */
export function observationOf(row: ObservationRow): Observation {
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
