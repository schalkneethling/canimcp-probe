import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createD1Store } from "../src/d1-store.ts";
import worker from "../src/worker.ts";
import {
  ALLOWED_HOSTNAMES,
  createHarness,
  describeObservationCall,
  legacyInitialize,
  legacyRequest,
  messagesOf,
  SESSION_KEY,
} from "./helpers.ts";
import { openLocalD1, type LocalD1 } from "./d1.ts";

const DESCRIBE = { name: "describe_observation", arguments: {} };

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

/** Every stored row as D1 returns it, as an export would read it. */
async function exportedRows(): Promise<Record<string, unknown>[]> {
  const { results } = await d1.db.prepare("SELECT * FROM observations").all();
  return results;
}

/** The text of a describe_observation call's result, one entry per line. */
async function toolText(response: Response): Promise<string[]> {
  const [message] = (await messagesOf(response)) as [{ result: { content: { text: string }[] } }];
  return message.result.content[0]?.text.split("\n") ?? [];
}

/** A probe whose clock and ids repeat, so two runs give the same text. */
function repeatableHarness(store: Parameters<typeof createHarness>[0]) {
  let id = 0;
  let tick = 0;
  return createHarness({
    ...store,
    newId: () => `00000000-0000-4000-8000-${String((id += 1)).padStart(12, "0")}`,
    now: () => new Date(Date.UTC(2026, 11, 17, 9, 0, (tick += 1))),
  });
}

/** A legacy initialize, then a tools/call that echoes the minted id; returns the call's text. */
async function legacyEncounter(harness: ReturnType<typeof createHarness>) {
  const initialized = await harness.serve(legacyInitialize());
  await initialized.text();
  await harness.settle();
  const minted = initialized.headers.get("mcp-session-id") ?? "";
  const called = await harness.serve(legacyRequest("tools/call", DESCRIBE, { sessionId: minted }));
  const lines = await toolText(called);
  await harness.settle();
  return { minted, lines };
}

describe("the migration", () => {
  it("changes nothing when it is applied a second time", async () => {
    const schema = () =>
      d1.db
        .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name")
        .all()
        .then(({ results }) => results);
    await d1.db
      .prepare(
        "INSERT INTO observations (observation_id, received_at, http_method, accept, origin, headers, method, protocol_revision, client_info, capabilities, classification, reply) VALUES ('kept', '2026-12-17T00:00:00.000Z', 'POST', 'both', 'absent', '{}', 'null', 'null', 'null', 'null', '{}', '{}')",
      )
      .run();
    const before = await schema();

    d1.executeMigrationFile();

    expect(await schema()).toEqual(before);
    expect((await exportedRows()).map((row) => row["observation_id"])).toEqual(["kept"]);
  }, 60_000);
});

describe("the D1 store behind the probe", () => {
  it("joins a legacy encounter the same way the in-memory store does", async () => {
    const inMemory = await legacyEncounter(repeatableHarness({}));
    const inD1 = await legacyEncounter(repeatableHarness({ store: createD1Store(d1.db) }));

    expect(inD1.lines).toEqual(inMemory.lines);
    expect(inD1.lines).toContain("Declaration: joined to this session's initialize request");
    const encounterId = inD1.minted.split(".")[0] ?? "";
    const rows = await createD1Store(d1.db).getEncounter(encounterId);
    expect(rows.map((row) => row.method)).toEqual(["initialize", "tools/call"]);
  });

  it("issues exactly one INSERT and no UPDATE for each request, on every write path", async () => {
    const statements: string[] = [];
    const spied = new Proxy(d1.db, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql: string) => {
            statements.push(sql);
            return target.prepare(sql);
          };
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const harness = createHarness({ store: createD1Store(spied) });
    const initialized = await harness.serve(legacyInitialize());
    await initialized.text();
    await harness.settle();
    const sessionId = initialized.headers.get("mcp-session-id") ?? "";
    // The initialize write that comes before the minted id, the tool's own
    // write, and the write after a reply.
    for (const request of [
      describeObservationCall(),
      legacyRequest("notifications/initialized", undefined, { sessionId }, null),
      legacyRequest("tools/call", DESCRIBE, { sessionId }),
    ]) {
      await (await harness.serve(request)).text();
      await harness.settle();
    }

    const writes = statements.filter((sql) => !/^\s*SELECT\b/i.test(sql));
    expect(writes).toHaveLength(4);
    for (const sql of writes) expect(sql).toMatch(/^\s*INSERT INTO observations\b/);
    expect(statements.some((sql) => /\bUPDATE\b/i.test(sql))).toBe(false);
    expect(await exportedRows()).toHaveLength(4);
  });

  it("stores none of the never-recorded items, as an export of the rows would show them", async () => {
    const identifying = {
      authorization: "Bearer secret-token-value",
      cookie: "session=cookie-value",
      "user-agent": "agent-string/9.9",
      "x-forwarded-for": "203.0.113.7",
      "cf-connecting-ip": "198.51.100.23",
      origin: "https://inspector.example.test",
      "mcp-session-id": "foreign-session-id-value",
    };
    const harness = createHarness({ store: createD1Store(d1.db) });
    const response = await harness.serve(
      describeObservationCall({
        headers: identifying,
        capabilities: { roots: {} },
      }),
    );
    await response.text();
    const withArguments = await harness.serve(
      legacyRequest("tools/call", {
        name: "describe_observation",
        arguments: { secret: "tool-argument-value" },
      }),
    );
    await withArguments.text();
    await harness.settle();

    const exported = JSON.stringify(await exportedRows()).toLowerCase();
    expect(await exportedRows()).toHaveLength(2);
    for (const [name, value] of Object.entries(identifying)) {
      if (name !== "origin" && name !== "mcp-session-id") expect(exported).not.toContain(name);
      expect(exported).not.toContain(value.toLowerCase());
    }
    expect(exported).not.toContain("inspector.example.test");
    // The Mcp-Name header and params.name both carry the tool name.
    expect(exported).not.toContain("describe_observation");
    expect(exported).not.toContain("tool-argument-value");
  });

  it("still answers when the D1 write throws, and the tool text says storage is unconfirmed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = new Proxy(d1.db, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql: string) => {
            if (/^\s*INSERT\b/i.test(sql)) throw new RangeError("D1_ERROR: no such table");
            return target.prepare(sql);
          };
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const harness = createHarness({ store: createD1Store(failing) });
    const response = await harness.serve(describeObservationCall());
    const lines = await toolText(response);
    await harness.settle();

    expect(response.status).toBe(200);
    expect(lines).toContain(
      "Retention: the probe could not confirm that it stored this observation; if it did, it deletes it after 90 days",
    );
    // A rejected write may still have committed, so the deletion command stays.
    expect(lines.some((line) => line.startsWith("Delete this observation: POST"))).toBe(true);
    expect(await exportedRows()).toHaveLength(0);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ storeError: "RangeError" })]]);
    warn.mockRestore();
  });
});

describe("the Worker entry", () => {
  const env = () =>
    ({
      DB: d1.db,
      ALLOWED_ORIGIN_HOSTNAMES: ALLOWED_HOSTNAMES,
      SESSION_ID_KEY: SESSION_KEY,
      RETENTION_DAYS: 90,
    }) as unknown as Env;
  const ctx = () => {
    const pending: Promise<unknown>[] = [];
    return {
      pending,
      ctx: {
        waitUntil: (promise: Promise<unknown>) => {
          pending.push(promise);
        },
        passThroughOnException: () => {},
        props: {},
      } as unknown as ExecutionContext,
    };
  };

  it("stores a request's row in D1", async () => {
    const { pending, ctx: context } = ctx();
    const response = await worker.fetch(describeObservationCall(), env(), context);
    const lines = await toolText(response);
    await Promise.all(pending);

    const rows = await exportedRows();
    expect(rows).toHaveLength(1);
    expect(lines).toContain(`Observation id: ${String(rows[0]?.["observation_id"])}`);
    expect(lines).toContain(
      "Retention: the probe stored this observation, and deletes it after 90 days",
    );
  });

  it("purges rows older than RETENTION_DAYS on its schedule", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const scheduledTime = Date.UTC(2026, 11, 17, 3, 17);
    const daysAgo = (days: number) =>
      new Date(scheduledTime - days * 24 * 60 * 60 * 1000).toISOString();
    const insert = (id: string, receivedAt: string) =>
      d1.db
        .prepare(
          "INSERT INTO observations (observation_id, received_at, http_method, accept, origin, headers, method, protocol_revision, client_info, capabilities, classification, reply) VALUES (?1, ?2, 'POST', 'both', 'absent', '{}', 'null', 'null', 'null', 'null', '{}', '{}')",
        )
        .bind(id, receivedAt)
        .run();
    await insert("old", daysAgo(91));
    await insert("recent", daysAgo(89));

    await worker.scheduled(
      { scheduledTime, cron: "17 3 * * *", noRetry: () => {} } as ScheduledController,
      env(),
    );

    expect((await exportedRows()).map((row) => row["observation_id"])).toEqual(["recent"]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ purged: 1 })]]);
    log.mockRestore();
  });

  it("falls back to 90 days for an unusable RETENTION_DAYS, and says so without its value", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const scheduledTime = Date.UTC(2026, 11, 17, 3, 17);
    const insert = (id: string, days: number) =>
      d1.db
        .prepare(
          "INSERT INTO observations (observation_id, received_at, http_method, accept, origin, headers, method, protocol_revision, client_info, capabilities, classification, reply) VALUES (?1, ?2, 'POST', 'both', 'absent', '{}', 'null', 'null', 'null', 'null', '{}', '{}')",
        )
        .bind(id, new Date(scheduledTime - days * 24 * 60 * 60 * 1000).toISOString())
        .run();
    await insert("old", 91);
    await insert("kept", 31);

    await worker.scheduled(
      { scheduledTime, cron: "17 3 * * *", noRetry: () => {} } as ScheduledController,
      { ...env(), RETENTION_DAYS: "30" } as unknown as Env,
    );

    expect((await exportedRows()).map((row) => row["observation_id"])).toEqual(["kept"]);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ retentionDaysFallback: 90 })]]);
    log.mockRestore();
    warn.mockRestore();
  });
});
