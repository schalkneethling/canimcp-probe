-- The observations table: one row per request, inserted once with the reply
-- the client got and never updated (src/observation.ts, `Observation`). Every
-- statement is IF NOT EXISTS, so applying this file twice changes nothing.
--
-- Columns that hold a fixed vocabulary or an id are plain TEXT. Columns that
-- hold a StoredString, an object or client-declared capabilities are JSON
-- text, never SQL NULL, because a StoredString can be a string, null or a
-- marker object, and plain TEXT would lose that difference. SQLite reads
-- them with ->> (for example `method ->> '$'`).
--
-- One insert writes 5 D1 rows: the table row, the automatic index on the
-- TEXT primary key (which /forget, issue #9, looks rows up by) and the three
-- indexes below. ADR-0001's spike table wrote 4, because its key was the
-- rowid. The daily counts in 0002_daily_counts.sql add 1 row each.
--
-- Nothing here identifies a person: no IP address, no User-Agent, no
-- Authorization or Cookie value, no body (pilot spec, section 6).
CREATE TABLE IF NOT EXISTS observations (
	observation_id TEXT PRIMARY KEY NOT NULL,
	-- ISO 8601 in UTC with a Z suffix, so text order is time order.
	received_at TEXT NOT NULL,
	reporter_label TEXT,
	http_method TEXT NOT NULL,
	accept TEXT NOT NULL,
	origin TEXT NOT NULL,
	-- JSON: header presence and agreement facts, never a header value.
	headers TEXT NOT NULL,
	encounter_id TEXT,
	-- JSON StoredString.
	method TEXT NOT NULL,
	-- JSON StoredString.
	protocol_revision TEXT NOT NULL,
	era TEXT,
	-- JSON StoredClientInfo, or JSON null when the client sent no clientInfo.
	client_info TEXT NOT NULL,
	-- JSON: the capabilities as stored (whole, key list or type marker),
	-- or JSON null when the client sent none.
	capabilities TEXT NOT NULL,
	capabilities_stored_as TEXT,
	shape_id TEXT,
	-- JSON Classification.
	classification TEXT NOT NULL,
	-- JSON ProbeReply.
	reply TEXT NOT NULL
) STRICT;

-- getEncounter runs on every legacy tools/call, so its cost must grow with
-- the session, not with the whole table (issue #7). received_at is in the
-- index too, so the rows come back in order without a sort.
CREATE INDEX IF NOT EXISTS idx_observations_encounter_id ON observations (encounter_id, received_at);
-- Deletion by reporter label (issue #9) and the per-label daily cap (issue #8).
CREATE INDEX IF NOT EXISTS idx_observations_reporter_label ON observations (reporter_label);
-- The retention purge and the daily caps read by time.
CREATE INDEX IF NOT EXISTS idx_observations_received_at ON observations (received_at);
