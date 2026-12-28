import { observationOf, type ObservationRow } from "../d1-store.ts";
import { dayOf } from "../limits.ts";
import type { Observation } from "../observation.ts";
import type { ObservationReport } from "../report/schema.ts";
import { buildReport } from "./build-report.ts";
import { PublicError } from "./public-error.ts";

/** Runs one SQL statement and resolves to what `wrangler d1 execute --json` prints for it. */
export type ExecuteSql = (sql: string) => Promise<string>;

type Window = ObservationReport["observation_window"];

/**
 * D1 refuses a query result over 50 MB. A row holds at most 8 KiB of
 * capabilities and a few strings of 200 characters, so a page stays under it.
 */
const PAGE_ROWS = 2_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reads the stored rows of the last complete days and builds their report.
 * Throws, and so writes nothing, when the rows cannot be read or the report
 * does not match its schema.
 */
export async function exportReport({
  execute,
  now,
  retentionDays,
  since,
  commit,
  environment,
}: {
  execute: ExecuteSql;
  now: Date;
  retentionDays: number;
  /** The first UTC day the probe was public. */
  since: string;
  commit: string;
  environment: string;
}): Promise<{ report: ObservationReport; rowCount: number }> {
  const window = windowOf(now, retentionDays, since);
  const rows = await readRows(execute, window);
  const report = await buildReport(rows, {
    generatedAt: now.toISOString(),
    window,
    commit,
    environment,
  });
  return { report, rowCount: rows.length };
}

/**
 * The UTC days the database holds in full. Today is not over, and the daily
 * purge has already deleted part of the oldest day. The window never starts
 * before the probe did, or a report would claim days on which nothing could be
 * seen.
 */
export function windowOf(now: Date, retentionDays: number, since: string): Window {
  if (retentionDays < 2) {
    throw new PublicError("RETENTION_DAYS is too short to hold a complete day");
  }
  const oldest = daysBefore(now, retentionDays - 1);
  return { from: oldest < since ? since : oldest, to: daysBefore(now, 1) };
}

const daysBefore = (now: Date, days: number) =>
  dayOf(new Date(now.getTime() - days * DAY_MS).toISOString());

/**
 * Every row of the window, oldest first. Each page starts after the last row
 * of the one before, not at an offset, so a row deleted with /forget in
 * between never makes the next page skip another.
 */
export async function readRows(
  execute: ExecuteSql,
  window: Window,
  pageRows: number = PAGE_ROWS,
): Promise<Observation[]> {
  // Text order is time order (migrations/0001_init.sql), and a day sorts before its times.
  const end = dayOf(new Date(Date.parse(window.to) + DAY_MS).toISOString());
  const rows: Observation[] = [];
  let after = [window.from, ""];
  for (;;) {
    const page = resultsOf(
      await execute(
        `SELECT * FROM observations WHERE (received_at, observation_id) > (${after.map(quoted).join(", ")}) AND received_at < ${quoted(end)} ORDER BY received_at, observation_id LIMIT ${pageRows}`,
      ),
    );
    for (const row of page) rows.push(observationOf(row));
    const last = page.at(-1);
    if (last === undefined || page.length < pageRows) return rows;
    after = [last.received_at, last.observation_id];
  }
}

/** `d1 execute` takes no bound values, so a value goes into the SQL as a quoted string. */
const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** The rows in wrangler's output: an array with one object per statement (ADR-0001, section 13). */
function resultsOf(output: string): ObservationRow[] {
  const statements = parsed(output);
  if (Array.isArray(statements) && statements.length === 1) {
    const [{ success, results }] = statements as [{ success?: unknown; results?: unknown }];
    if (success === true && Array.isArray(results)) return results as ObservationRow[];
  }
  throw new PublicError("wrangler did not return one successful result");
}

function parsed(output: string): unknown {
  try {
    return JSON.parse(output);
  } catch {
    // JSON.parse's message quotes the text, which holds rows.
    return null;
  }
}

/** The text of a report file. */
export const reportText = (report: ObservationReport) => `${JSON.stringify(report, null, 2)}\n`;
