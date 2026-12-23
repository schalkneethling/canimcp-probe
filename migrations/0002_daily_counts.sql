-- The daily counts behind the per-label and global caps (issue #8,
-- src/limits.ts). One row per UTC day and scope: `global`, or `label:` and a
-- reporter label. Every statement is IF NOT EXISTS, so applying this file
-- twice changes nothing.
--
-- `admitted` is the observation id of the last row this count let through.
-- Storing a row checks the label's count, then the global count, then inserts
-- the row only if both counts admitted it, all in one D1 batch, which runs as
-- one transaction, so concurrent requests cannot pass a cap.
--
-- WITHOUT ROWID makes the primary key the table itself, so counting a row
-- writes 1 D1 row, not 2. A stored request writes 7 rows in all: 5 for the
-- observation and 1 for each count.
--
-- A label's count is about that label, so the daily purge deletes every
-- count from before the current UTC day.
CREATE TABLE IF NOT EXISTS daily_counts (
	-- YYYY-MM-DD in UTC.
	day TEXT NOT NULL,
	scope TEXT NOT NULL,
	count INTEGER NOT NULL,
	admitted TEXT NOT NULL,
	-- 1 once the global cap has raised its alert for the day; 0 otherwise.
	alerted INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (day, scope)
) STRICT, WITHOUT ROWID;
