// Writes the observation report from the deployed probe's database:
// reports/<date>.json, and the same report as reports/latest.json. It runs in
// a public GitHub Actions log, so it prints counts and error codes, never a
// row, wrangler's own output or the message of an unexpected error.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { unstable_readConfig } from "wrangler";
import { exportReport, reportText } from "../src/aggregate/export-report.ts";
import { PublicError } from "../src/aggregate/public-error.ts";
import { dayOf } from "../src/limits.ts";
import { retentionDaysOf } from "../src/retention.ts";

/** The first deployment (docs/runbook.md, "Which commands were run"). */
const FIRST_PUBLIC_DAY = "2026-12-23";

/**
 * Runs a query on the remote database. Its output goes to this script, not to
 * the log. Wrangler would also write it to a log file on disk, where the rows
 * would outlive a deletion, so that is off.
 */
const execute = (sql: string) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      "pnpm",
      ["exec", "wrangler", "d1", "execute", "DB", "--remote", "--json", "--command", sql],
      { maxBuffer: Infinity, env: { ...process.env, WRANGLER_WRITE_LOGS: "false" } },
      (error, stdout, stderr) => {
        if (error === null) return resolve(stdout);
        const cloudflareCode = /\[code: (\d+)\]/.exec(stdout + stderr)?.[1];
        const detail =
          cloudflareCode === undefined ? "" : ` (Cloudflare error code ${cloudflareCode})`;
        reject(new PublicError(`wrangler exited with ${error.code}${detail}`));
      },
    );
  });

try {
  const { values } = parseArgs({ options: { out: { type: "string", default: "reports" } } });
  const { vars, routes } = unstable_readConfig({ config: "wrangler.jsonc" });
  const [route] = routes ?? [];
  const now = new Date();
  const { report, rowCount } = await exportReport({
    execute,
    now,
    retentionDays: retentionDaysOf(vars["RETENTION_DAYS"]),
    since: FIRST_PUBLIC_DAY,
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    environment: `https://${typeof route === "object" ? route.pattern : route}`,
  });

  const dated = `${dayOf(now.toISOString())}.json`;
  mkdirSync(values.out, { recursive: true });
  for (const file of [dated, "latest.json"]) {
    writeFileSync(path.join(values.out, file), reportText(report));
  }
  console.log(`Read ${rowCount} rows.`);
  console.log(
    `Wrote ${dated} and latest.json: ${report.shapes.length} shapes, ${report.clients.length} clients.`,
  );
} catch (error) {
  console.error(
    error instanceof PublicError
      ? error.message
      : `The export failed with an unexpected error: ${(error as Error)?.name}`,
  );
  process.exitCode = 1;
}
