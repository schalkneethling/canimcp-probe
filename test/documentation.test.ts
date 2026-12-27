import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { createD1Store } from "../src/d1-store.ts";
import { REPORTER_LABEL_HEADER, reporterLabelOf, routeOf } from "../src/edge.ts";
import { forgetCommand } from "../src/forget.ts";
import { GLOBAL_DAILY_CAP } from "../src/limits.ts";
import type { Observation } from "../src/observation.ts";
import { unstable_readConfig } from "wrangler";
import { openLocalD1, type LocalD1 } from "./d1.ts";
import { modernRow, sessionRow } from "./observations.ts";

const ORIGIN = "https://canimcp-probe.browser-compat.dev";
const guide = readFileSync("docs/add-the-probe.md", "utf8");
const runbook = readFileSync("docs/runbook.md", "utf8");

/** The text under a heading, up to the next heading of the same or a higher level. */
function section(markdown: string, heading: string): string {
  const [, rest] = markdown.split(`\n${heading}\n`);
  if (rest === undefined) throw new Error(`No heading "${heading}"`);
  const level = heading.indexOf(" ");
  return rest.split(new RegExp(`\n#{1,${level}} `))[0]!;
}

function codeBlocks(markdown: string, language: string): string[] {
  return [...markdown.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)]
    .filter(([, found]) => found === language)
    .map(([, , code]) => code!);
}

describe("docs/add-the-probe.md", () => {
  it.each(["Claude Code", "Cursor", "MCP Inspector", "mcp-remote"])(
    "says when each client was checked, and with which version: %s",
    (client) => {
      expect(section(guide, `### ${client}`)).toMatch(
        /\*\*Checked:\*\* 2026-\d\d-\d\d with .*\d+\.\d+\.\d+/,
      );
    },
  );

  it("gives JSON a client can read, with the real endpoint and the label in a header", () => {
    const blocks = codeBlocks(guide, "json").map((block) => JSON.parse(block) as unknown);
    expect(blocks).toEqual([
      {
        mcpServers: {
          "canimcp-probe": {
            url: `${ORIGIN}/mcp`,
            headers: { "Reporter-Label": "<your-label>" },
          },
        },
      },
      {
        mcpServers: {
          "canimcp-probe": {
            command: "npx",
            args: [
              "-y",
              expect.stringMatching(/^mcp-remote@\d+\.\d+\.\d+$/),
              `${ORIGIN}/mcp`,
              "--transport",
              "http-only",
              "--header",
              "Reporter-Label:<your-label>",
            ],
          },
        },
      },
    ]);
  });

  it("gives commands with the real endpoint, header and tool name", () => {
    const commands = codeBlocks(guide, "bash").filter((block) => block.includes("--header"));
    expect(commands).toHaveLength(3);
    for (const command of commands) {
      expect(command).toContain(` ${ORIGIN}/mcp `);
      expect(command).toContain(`--header "${REPORTER_LABEL_HEADER}: <your-label>"`);
    }
    const server = readFileSync("src/server.ts", "utf8");
    const tool = /TOOL_NAME = "(\w+)"/.exec(server)![1]!;
    expect(commands.at(-1)).toContain(`--tool-name ${tool}\n`);
    expect(section(guide, "### Claude Code")).toContain(`Call the ${tool} tool`);
  });

  it.each(["docs/add-the-probe.md", "public/index.html"])(
    "never shows a placeholder the probe would accept as a label: %s",
    (file) => {
      // Everyone who pasted it unchanged would share one label, and could delete each other's rows.
      const text = readFileSync(file, "utf8").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
      const inHeaders = [...text.matchAll(/Reporter-Label(?:: ?|": ")([^\s"`]+)/g)];
      const inPaths = [...text.matchAll(/\/mcp\/r\/([^\s"`]+?)(?=<\/|\s)/g)];
      expect(inHeaders.length).toBeGreaterThan(0);
      expect(inPaths.length).toBeGreaterThan(0);
      for (const [, label] of inHeaders) {
        const headers = new Headers({ [REPORTER_LABEL_HEADER]: label!.replace(/<\/.*/, "") });
        expect(reporterLabelOf(headers, null)).toBeNull();
      }
      for (const [, label] of inPaths) expect(routeOf(`/mcp/r/${label}`)).toEqual({ label: null });
    },
  );

  it("gives the deletion commands the tool and the privacy notice give", () => {
    const byId = forgetCommand(`${ORIGIN}/forget`, "OBSERVATION_ID");
    const byLabel = byId.replace(
      '{"observation_id":"OBSERVATION_ID"}',
      '{"reporter_label":"REPORTER_LABEL"}',
    );
    const deletion = section(guide, "## Delete what you sent");
    const notice = readFileSync("public/privacy.html", "utf8");
    for (const command of [byId, byLabel]) {
      expect(deletion).toContain(command);
      expect(notice).toContain(command);
    }
  });

  it("is linked from the landing page and the README", () => {
    expect(readFileSync("public/index.html", "utf8")).toContain("docs/add-the-probe.md");
    expect(readFileSync("README.md", "utf8")).toContain("(docs/add-the-probe.md)");
  });
});

describe("docs/runbook.md", () => {
  const ID = "6f1c2b9e-3d4a-4e5f-8a7b-0c1d2e3f4a5b";
  let d1: LocalD1;

  beforeAll(async () => {
    d1 = await openLocalD1();
  }, 60_000);
  afterAll(async () => {
    await d1.dispose();
  });
  beforeEach(async () => {
    await d1.db.batch([
      d1.db.prepare("DELETE FROM observations"),
      d1.db.prepare("DELETE FROM daily_counts"),
    ]);
  });

  /**
   * Runs the SQL of every command under a heading, with its placeholder filled
   * in. The search takes its value as hex, as the shell command does.
   */
  async function run(heading: string, fill: Record<string, string> = {}) {
    const commands = [...section(runbook, heading).matchAll(/--command "([^"]+)"/g)];
    expect(commands.length).toBeGreaterThan(0);
    const statements = commands
      .flatMap(([, sql]) => sql!.split(";"))
      .map((sql) =>
        Object.entries(fill).reduce((text, [name, value]) => text.replaceAll(name, value), sql),
      );
    return d1.db.batch<Record<string, unknown>>(statements.map((sql) => d1.db.prepare(sql)));
  }

  async function store(...rows: Observation[]) {
    const store = createD1Store(d1.db);
    for (const row of rows) await store.add(row);
  }

  async function stored(): Promise<string[]> {
    const { results } = await d1.db
      .prepare("SELECT observation_id FROM observations ORDER BY rowid")
      .all<{ observation_id: string }>();
    return results.map((row) => row.observation_id);
  }

  it("deletes one row by observation id", async () => {
    await store(modernRow({ observationId: ID }), modernRow({ observationId: "other" }));
    await run("### By observation id", { OBSERVATION_ID: ID });
    expect(await stored()).toEqual(["other"]);
  });

  it("deletes a session", async () => {
    await store(
      sessionRow("session-1", "tools/list"),
      sessionRow("session-1", "tools/call"),
      sessionRow("session-2", "tools/list", { observationId: "other" }),
    );
    await run("### By session", { ENCOUNTER_ID: "session-1" });
    expect(await stored()).toEqual(["other"]);
  });

  it("deletes a label's rows and its counts", async () => {
    await store(
      modernRow({ reporterLabel: "label-one" }),
      modernRow({ reporterLabel: "label-two", observationId: "other" }),
    );
    await run("### By reporter label", { REPORTER_LABEL: "label-one" });
    expect(await stored()).toEqual(["other"]);
    const { results } = await d1.db.prepare("SELECT scope FROM daily_counts ORDER BY scope").all();
    expect(results).toEqual([{ scope: "global" }, { scope: "label:label-two" }]);
  });

  it("deletes a label's rows and its counts, by the id of one of them", async () => {
    await store(
      modernRow({ reporterLabel: "label-one", observationId: ID }),
      modernRow({ reporterLabel: "label-one" }),
      modernRow({ observationId: "unlabeled" }),
      modernRow({ reporterLabel: "label-two", observationId: "other" }),
    );
    await run("### By the label of a row", { OBSERVATION_ID: ID });
    expect(await stored()).toEqual(["unlabeled", "other"]);
    const { results } = await d1.db.prepare("SELECT scope FROM daily_counts ORDER BY scope").all();
    expect(results).toEqual([{ scope: "global" }, { scope: "label:label-two" }]);
  });

  it("deletes nothing by the label of a row that has none", async () => {
    await store(modernRow({ observationId: ID }), modernRow({ observationId: "other" }));
    await run("### By the label of a row", { OBSERVATION_ID: ID });
    expect(await stored()).toEqual([ID, "other"]);
  });

  it("never puts a value a client chose into a command", () => {
    // A shell runs $(...) and backticks inside double quotes.
    const incident = section(runbook, "## If a stored row holds something it should not");
    for (const block of codeBlocks(incident, "bash")) {
      expect(block.replace("read -r VALUE", "")).not.toMatch(/(?<!\$)\bVALUE\b/);
    }
    expect(section(runbook, "### Find the rows")).toContain("read -r VALUE");
    expect(incident).toContain('-S"$VALUE"');
  });

  it("finds the rows that hold a value", async () => {
    const holding = [
      modernRow({ client: { name: "has SECRET-1 in it" } }),
      modernRow({ client: { version: "SECRET-1" } }),
      modernRow({ capabilities: { "SECRET-1": {} } }),
      modernRow({ method: "SECRET-1" }),
      modernRow({ protocolRevision: "SECRET-1" }),
      modernRow({ reporterLabel: "SECRET-1" }),
    ];
    await store(modernRow(), ...holding);
    const [found] = await run("### Find the rows", {
      $HEX: Buffer.from("SECRET-1").toString("hex"),
    });
    expect(found!.results.map((row) => row["observation_id"])).toEqual(
      holding.map((row) => row.observationId),
    );
    expect(JSON.stringify(found!.results)).not.toContain("SECRET-1");
  });

  it("purges only rows past the retention period", async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    await store(
      modernRow({ receivedAt: daysAgo(91) }),
      modernRow({ receivedAt: daysAgo(89), observationId: "other" }),
    );
    const { vars } = unstable_readConfig({ config: "wrangler.jsonc" });
    expect(section(runbook, "## Purge by hand")).toContain(
      `'-${vars["RETENTION_DAYS"] as number} days'`,
    );
    await run("## Purge by hand");
    expect(await stored()).toEqual(["other"]);
  });

  it.each([0, 2])("stops storing for the day, and starts again: %i rows before", async (before) => {
    const today = () => modernRow({ receivedAt: new Date().toISOString() });
    await store(...Array.from({ length: before }, today));
    await run("### Stop storing");
    await store(today());
    expect(await stored()).toHaveLength(before);
    // The refused row marked the day alerted, although no cap was reached.
    await run("### Start storing again");
    await store(today());
    expect(await stored()).toHaveLength(before + 1);
    const { results } = await d1.db.prepare("SELECT count, alerted FROM daily_counts").all();
    expect(results).toEqual([{ count: before + 1, alerted: 0 }]);
  });

  it("keeps what was already counted against the daily cap, even for deleted rows", async () => {
    const day = new Date().toISOString().slice(0, 10);
    const row = async () =>
      d1.db.prepare("SELECT count, alerted FROM daily_counts WHERE scope = 'global'").first();
    await d1.db
      .prepare(
        "INSERT INTO daily_counts (day, scope, count, admitted) VALUES (?1, 'global', 3000, '')",
      )
      .bind(day)
      .run();
    await run("### Stop storing");
    await run("### Stop storing");
    await run("### Start storing again");
    await run("### Start storing again");
    expect(await row()).toEqual({ count: 3000, alerted: 0 });

    await d1.db
      .prepare("UPDATE daily_counts SET count = ?1, alerted = 1")
      .bind(GLOBAL_DAILY_CAP)
      .run();
    await run("### Stop storing");
    await run("### Start storing again");
    expect(await row()).toEqual({ count: GLOBAL_DAILY_CAP, alerted: 1 });
  });

  it("deletes a value left in a label's daily count, whose rows are gone", async () => {
    await store(
      modernRow({ reporterLabel: "SECRET-1", observationId: ID }),
      modernRow({ reporterLabel: "label-two" }),
    );
    await run("### By observation id", { OBSERVATION_ID: ID });
    const scopes = async () =>
      (await d1.db.prepare("SELECT scope FROM daily_counts ORDER BY scope").all()).results;
    await run("### Delete them", { $HEX: "" });
    expect(await scopes()).toHaveLength(3);
    await run("### Delete them", { $HEX: Buffer.from("SECRET-1").toString("hex") });
    expect(await scopes()).toEqual([{ scope: "global" }, { scope: "label:label-two" }]);
  });

  it("names the time a deleted row can still be recovered", () => {
    const incident = section(runbook, "## If a stored row holds something it should not");
    expect(incident).toMatch(/Time Travel/);
    expect(incident).toMatch(/30 days/);
    expect(incident).toMatch(/never restore/i);
  });
});
