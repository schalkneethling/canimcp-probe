import { execFile, execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { unstable_readConfig } from "wrangler";
import { exportReport, readRows, reportText, windowOf } from "../src/aggregate/export-report.ts";
import { createD1Store } from "../src/d1-store.ts";
import type { Observation } from "../src/observation.ts";
import { openLocalD1, type LocalD1 } from "./d1.ts";
import { modernRow } from "./observations.ts";
import { compileCommittedSchema } from "./report-validator.ts";

const DUMP = readFileSync("test/fixtures/observations-dump.json", "utf8");
const GOLDEN = readFileSync("test/fixtures/golden-report.json", "utf8");
const MARKER = "row-content-marker-77";
const EMPTY = JSON.stringify([{ results: [], success: true, meta: {} }]);

const CONTEXT = {
  now: new Date("2026-12-21T04:41:00.000Z"),
  retentionDays: 90,
  since: "2026-09-01",
  commit: "5c77e98",
  environment: "https://canimcp-probe.browser-compat.dev",
};

describe("exportReport", () => {
  it("turns the fixture dump into the golden report, byte for byte", async () => {
    const { report, rowCount } = await exportReport({ ...CONTEXT, execute: async () => DUMP });
    expect(reportText(report)).toBe(GOLDEN);
    expect(rowCount).toBe(JSON.parse(DUMP)[0].results.length);
    expect(rowCount).toBeGreaterThan(0);
  });

  it("gives a valid report with no shapes when there are no rows", async () => {
    const { report, rowCount } = await exportReport({ ...CONTEXT, execute: async () => EMPTY });
    const validate = compileCommittedSchema();
    expect(validate(JSON.parse(reportText(report)))).toBe(true);
    expect(report.shapes).toEqual([]);
    expect(rowCount).toBe(0);
  });

  it.each([
    ["not JSON", `{"clientInfo": ${MARKER}`],
    ["an error object", JSON.stringify({ error: { text: MARKER } })],
    ["a failed statement", JSON.stringify([{ results: [], success: false, error: MARKER }])],
    ["no result", "[]"],
    ["two results", JSON.stringify([...JSON.parse(EMPTY), ...JSON.parse(EMPTY)])],
  ])("refuses output that is %s, without quoting it", async (_, output) => {
    const failure = exportReport({ ...CONTEXT, execute: async () => output });
    await expect(failure).rejects.toThrow("wrangler did not return one successful result");
    await expect(failure).rejects.not.toThrow(MARKER);
  });
});

describe("windowOf", () => {
  it("covers the UTC days that are complete and that no purge has touched", () => {
    // The purge at 03:17 on the 21st deleted rows from before 03:17 on 22 September.
    expect(windowOf(new Date("2026-12-21T04:41:00.000Z"), 90, "2026-09-01")).toEqual({
      from: "2026-09-23",
      to: "2026-12-20",
    });
  });

  it("follows a shorter retention period", () => {
    expect(windowOf(new Date("2026-12-21T00:00:00.000Z"), 2, "2026-09-01")).toEqual({
      from: "2026-12-20",
      to: "2026-12-20",
    });
  });

  it("does not start before the probe was public", () => {
    expect(windowOf(new Date("2026-12-28T04:41:00.000Z"), 90, "2026-12-23")).toEqual({
      from: "2026-12-23",
      to: "2026-12-27",
    });
  });

  it("refuses a retention period too short to hold a complete day", () => {
    expect(() => windowOf(new Date("2026-12-21T04:41:00.000Z"), 1, "2026-09-01")).toThrow(
      /complete day/,
    );
  });
});

describe("readRows, through wrangler and a local database", () => {
  const window = { from: "2026-12-19", to: "2026-12-20" };
  let d1: LocalD1;
  beforeAll(async () => {
    d1 = await openLocalD1();
  }, 60_000);
  afterAll(async () => {
    await d1.dispose();
  });

  beforeEach(async () => {
    await d1.db.prepare("DELETE FROM observations").run();
  });

  it("reads every row of the window once, in pages, as it was stored", async () => {
    const at = (receivedAt: string, observationId: string, more: Partial<Observation> = {}) =>
      modernRow({ receivedAt, observationId, ...more });
    const inside = [
      at("2026-12-19T00:00:00.000Z", "a"),
      // Four rows in one millisecond, over a page boundary at the id that needs quoting.
      at("2026-12-20T10:00:00.000Z", "b", { method: null, clientInfo: null, capabilities: null }),
      at("2026-12-20T10:00:00.000Z", "c'; DROP TABLE observations; --"),
      at("2026-12-20T10:00:00.000Z", "c("),
      at("2026-12-20T10:00:00.000Z", "d", { reporterLabel: "label-aaaa" }),
      at("2026-12-20T23:59:59.999Z", "e"),
    ];
    const store = createD1Store(d1.db);
    for (const row of [
      at("2026-12-18T23:59:59.999Z", "before"),
      ...inside.toReversed(),
      at("2026-12-21T00:00:00.000Z", "after"),
    ]) {
      await store.add(row);
    }

    let queries = 0;
    const execute = async (sql: string) => {
      queries += 1;
      return d1.executeJson(sql);
    };
    expect(await readRows(execute, window, 3)).toEqual(inside);
    // Two full pages, and an empty one that ends the read.
    expect(queries).toBe(3);
  }, 60_000);

  it("skips no row when one it has read is deleted between pages", async () => {
    const rows = ["a", "b", "c", "d"].map((observationId) =>
      modernRow({ receivedAt: "2026-12-20T10:00:00.000Z", observationId }),
    );
    const store = createD1Store(d1.db);
    for (const row of rows) await store.add(row);

    let queries = 0;
    const execute = async (sql: string) => {
      queries += 1;
      if (queries === 2) {
        await d1.db.prepare("DELETE FROM observations WHERE observation_id = 'a'").run();
      }
      return d1.executeJson(sql);
    };
    expect(await readRows(execute, window, 2)).toEqual(rows);
  }, 60_000);
});

describe("scripts/export-report.ts", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "canimcp-probe-export-"));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  /** Runs the script with a stand-in for `pnpm exec wrangler` that prints `output`. */
  async function run(output: string, exitCode = 0) {
    writeFileSync(path.join(folder, "output"), output);
    const pnpm = path.join(folder, "pnpm");
    writeFileSync(
      pnpm,
      `#!/bin/sh\necho "$WRANGLER_WRITE_LOGS $@" > '${folder}/args'\ncat '${folder}/output'\ncat '${folder}/output' >&2\nexit ${exitCode}\n`,
    );
    chmodSync(pnpm, 0o755);
    const reports = path.join(folder, "reports");
    const env = { ...process.env, PATH: `${folder}${path.delimiter}${process.env["PATH"]}` };
    const { code, log } = await new Promise<{ code: number | null; log: string }>((resolve) => {
      const child = execFile(
        process.execPath,
        ["scripts/export-report.ts", "--out", reports],
        { env },
        (_, stdout, stderr) => resolve({ code: child.exitCode, log: stdout + stderr }),
      );
    });
    return {
      code,
      log,
      files: existsSync(reports) ? readdirSync(reports).toSorted() : [],
      reports,
    };
  }

  it("writes the dated report and latest.json, and prints only counts", async () => {
    const { code, log, files, reports } = await run(DUMP);
    expect(log).toMatch(
      /^Read \d+ rows\.\nWrote \d{4}-\d{2}-\d{2}\.json and latest\.json: \d+ shapes, \d+ clients\.\n$/,
    );
    expect(code).toBe(0);
    expect(files).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}\.json$/), "latest.json"]);
    const [dated, latest] = files.map((file) => readFileSync(path.join(reports, file), "utf8"));
    expect(dated).toBe(latest);
    const report = JSON.parse(latest!);
    expect(report.shapes).toEqual(JSON.parse(GOLDEN).shapes);
    expect(report.producer).toMatchObject({
      commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      environment: "https://canimcp-probe.browser-compat.dev",
    });
    const { vars } = unstable_readConfig({ config: "wrangler.jsonc" });
    expect(report.observation_window).toEqual(
      windowOf(new Date(report.generated_at), Number(vars["RETENTION_DAYS"]), "2026-12-23"),
    );
    expect(readFileSync(path.join(folder, "args"), "utf8")).toMatch(
      /^false exec wrangler d1 execute DB --remote --json --command SELECT /,
    );
  }, 30_000);

  it("keeps the marker out of its output, and the marker is in the rows it read", async () => {
    expect(DUMP).toContain(MARKER);
    const { log, reports } = await run(DUMP);
    expect(log).not.toContain(MARKER);
    expect(readFileSync(path.join(reports, "latest.json"), "utf8")).not.toContain(MARKER);
  }, 30_000);

  it("writes nothing and exits non-zero when the report does not match its schema", async () => {
    const dump = JSON.parse(DUMP);
    for (const row of dump[0].results) row.received_at = `${MARKER}T`;
    const { code, log, files } = await run(JSON.stringify(dump));
    expect(code).toBe(1);
    expect(files).toEqual([]);
    expect(log).toContain("The report does not match its schema at shapes.0.first_seen");
    expect(log).not.toContain(MARKER);
  }, 30_000);

  it("does not quote a row it cannot read", async () => {
    const dump = JSON.parse(DUMP);
    dump[0].results[0].client_info = MARKER;
    const { code, log, files } = await run(JSON.stringify(dump));
    expect(code).toBe(1);
    expect(files).toEqual([]);
    expect(log).toBe("The export failed with an unexpected error: SyntaxError\n");
  }, 30_000);

  it("reports a wrangler failure by its codes alone", async () => {
    const { code, log, files } = await run(`${MARKER} [code: 7403]`, 3);
    expect(code).toBe(1);
    expect(files).toEqual([]);
    expect(log).toBe("wrangler exited with 3 (Cloudflare error code 7403)\n");
  }, 30_000);
});

describe("reports/", () => {
  it("holds only valid reports, and latest.json is the newest", () => {
    const validate = compileCommittedSchema();
    const files = readdirSync("reports").filter((file) => file.endsWith(".json"));
    for (const file of files) {
      expect(validate(JSON.parse(readFileSync(`reports/${file}`, "utf8"))), file).toBe(true);
    }
    const dated = files.filter((file) => file !== "latest.json").toSorted();
    if (dated.length > 0) {
      expect(readFileSync("reports/latest.json", "utf8")).toBe(
        readFileSync(`reports/${dated.at(-1)}`, "utf8"),
      );
    }
  });

  it("states the licence and the method, with the data statement", () => {
    const readme = readFileSync("reports/README.md", "utf8");
    expect(readme).toContain("CC BY 4.0");
    expect(readme).toContain("CC-BY-4.0");
    expect(readme).toContain("'pseudonymous reporter labels only'");
    expect(readme).toMatch(/## Method/);
  });
});
