import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getPlatformProxy } from "wrangler";

const ROOT = path.join(import.meta.dirname, "..");
const MIGRATION = path.join(ROOT, "migrations", "0001_init.sql");

/**
 * Runs a wrangler D1 command against the local database kept in `persistTo`,
 * the way a developer runs it (CONTRIBUTING.md). `--force` and `--yes` skip
 * the confirmation prompts, which the help text lists for each command.
 */
function wranglerD1(persistTo: string, args: string[]): string {
  return execFileSync(
    "pnpm",
    ["exec", "wrangler", "d1", ...args, "--local", "--persist-to", persistTo],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

export type LocalD1 = {
  db: D1Database;
  /** The local Rate Limiting binding from wrangler.jsonc, for tests of the whole Worker. */
  rateLimiter: RateLimit;
  /** Runs migrations/0001_init.sql again, outside the migrations table, as a second apply would. */
  executeMigrationFile(): void;
  /** What `wrangler d1 execute --json` prints for a query, as the report export reads it. */
  executeJson(sql: string): string;
  dispose(): Promise<void>;
};

/**
 * A local D1 database for one test file: a fresh folder, migrated with
 * `wrangler d1 migrations apply`, then opened through `getPlatformProxy` from
 * the same folder. `D1Database.exec` cannot run the migration itself, because
 * it splits its input at each line break.
 */
export async function openLocalD1(): Promise<LocalD1> {
  const persistTo = mkdtempSync(path.join(tmpdir(), "canimcp-probe-d1-"));
  wranglerD1(persistTo, ["migrations", "apply", "DB", "--force"]);
  // getPlatformProxy's `persist.path` is the folder wrangler itself writes,
  // which is `v3` inside the --persist-to folder.
  const proxy = await getPlatformProxy<Env>({
    persist: { path: path.join(persistTo, "v3") },
    remoteBindings: false,
    envFiles: [],
  });
  return {
    db: proxy.env.DB,
    rateLimiter: proxy.env.PROBE_RATE_LIMITER,
    executeMigrationFile: () => {
      wranglerD1(persistTo, ["execute", "DB", "--file", MIGRATION, "--yes"]);
    },
    executeJson: (sql) =>
      wranglerD1(persistTo, ["execute", "DB", "--json", "--yes", "--command", sql]),
    dispose: async () => {
      await proxy.dispose();
      rmSync(persistTo, { recursive: true, force: true });
    },
  };
}
