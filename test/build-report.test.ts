import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildReport } from "../src/aggregate/build-report.ts";
import { canonicalJson } from "../src/canonical-json.ts";
import type { Observation } from "../src/observation.ts";
import { storeCapabilities } from "../src/normalise.ts";
import type { ObservationReport, ReportShape } from "../src/report/schema.ts";
import { createHarness, legacyInitialize, legacyRequest, modernRequest } from "./helpers.ts";
import { initializeRow, modernRow, rejectedModernRow, sessionRow } from "./observations.ts";
import { compileCommittedSchema } from "./report-validator.ts";

const ALICE = "alice-label-1";
const BOB = "bob-label-22";

const CONTEXT = {
  generatedAt: "2026-12-21T00:00:00Z",
  window: { from: "2026-12-14", to: "2026-12-20" },
  commit: "dc12f5e",
  environment: "test",
};

const validateReport = compileCommittedSchema();

/** The report for some rows, checked against the committed JSON Schema every time. */
async function reportOf(...rows: Observation[]): Promise<ObservationReport> {
  const report = await buildReport(rows, CONTEXT);
  expect(validateReport(report), JSON.stringify(validateReport.errors)).toBe(true);
  return report;
}

async function onlyShapeOf(...rows: Observation[]): Promise<ReportShape> {
  const { shapes } = await reportOf(...rows);
  expect(shapes).toHaveLength(1);
  return shapes[0]!;
}

const legacyShapeOf = async (...rows: Observation[]) =>
  (await reportOf(...rows)).shapes.find((shape) => shape.era === "legacy");

const at = (time: string) => `2026-12-20T${time}.000Z`;

/** What the report holds where it withholds something a client sent. */
const WITHHELD = { _withheld: true };

/** Capabilities as the probe would have stored them. */
const declaring = (capabilities: unknown) => storeCapabilities(capabilities);

describe("counts", () => {
  it("counts encounters, reporters, anonymous encounters and every HTTP request", async () => {
    const shape = await onlyShapeOf(
      initializeRow("one", { reporterLabel: ALICE }),
      sessionRow("one", "notifications/initialized", { reporterLabel: ALICE }),
      sessionRow("one", null, { httpMethod: "GET", reporterLabel: ALICE }),
      initializeRow("two", { reporterLabel: BOB }),
      initializeRow("three"),
    );
    expect(shape).toMatchObject({
      encounters: 3,
      reporters: 2,
      anonymous_encounters: 1,
      requests: 5,
    });
  });

  it("counts one label once, however many encounters it has", async () => {
    const shape = await onlyShapeOf(
      modernRow({ reporterLabel: ALICE }),
      modernRow({ reporterLabel: ALICE }),
    );
    expect(shape).toMatchObject({ encounters: 2, reporters: 1, anonymous_encounters: 0 });
  });

  it("counts each modern request as its own encounter, even one that sends a session id", async () => {
    const report = await reportOf(
      initializeRow("one"),
      modernRow({ encounterId: "one" }),
      modernRow({ encounterId: "one" }),
    );
    expect(
      report.shapes.map(({ era, encounters, requests }) => [era, encounters, requests]),
    ).toEqual(
      expect.arrayContaining([
        ["legacy", 1, 1],
        ["modern", 2, 2],
      ]),
    );
  });

  it("leaves out requests that cannot be tied to a declaration", async () => {
    const report = await reportOf(
      // No session id, a session whose initialize row is gone, a failed initialize, an edge refusal.
      sessionRow(null, "tools/list"),
      sessionRow(null, null, { httpMethod: "GET" }),
      sessionRow("purged", "tools/list"),
      initializeRow(null, { reply: { status: 200, errorCode: -32603, negotiatedRevision: null } }),
      sessionRow(null, null, {
        era: null,
        classification: { kind: "edge", why: "invalid-json" },
      }),
    );
    expect(report.shapes).toEqual([]);
  });

  it("counts a session the probe issued no id for", async () => {
    const shape = await onlyShapeOf(initializeRow(null), initializeRow(null));
    expect(shape).toMatchObject({ encounters: 2, requests: 2 });
    expect(shape.transport.session_id_echoed).toEqual({});
    expect(shape.transport.revision_conveyed_by).toEqual({ initialize: 2 });
  });

  it("counts UTC days over every request, with the first and last", async () => {
    const shape = await onlyShapeOf(
      sessionRow("one", "tools/list", { receivedAt: "2026-12-19T00:00:01.000Z" }),
      initializeRow("one", { receivedAt: "2026-12-18T23:59:59.000Z" }),
      initializeRow("two", { receivedAt: "2026-12-16T08:00:00.000Z" }),
      initializeRow("three", { receivedAt: "2026-12-16T09:00:00.000Z" }),
    );
    expect(shape).toMatchObject({
      days_seen: 3,
      first_seen: "2026-12-16",
      last_seen: "2026-12-19",
    });
  });

  it("gives an empty, valid report for no rows", async () => {
    expect(await reportOf()).toEqual({
      report_version: 1,
      generated_at: "2026-12-21T00:00:00Z",
      observation_window: { from: "2026-12-14", to: "2026-12-20" },
      producer: {
        name: "canimcp-probe",
        url: "https://github.com/schalkneethling/canimcp-probe",
        commit: "dc12f5e",
        environment: "test",
      },
      data_statement: {
        personal_data_stored: "pseudonymous reporter labels only",
        details: "docs/pilot-spec.md, section 6: privacy and retention",
      },
      licence: "CC-BY-4.0",
      shapes: [],
      clients: [],
    });
  });

  it("keeps a session whose client then sent a batched initialize, in either row order", async () => {
    // The SDK answers the initialize in the batch, but a batch declares nothing.
    const batch = sessionRow("one", null, {
      protocolRevision: null,
      classification: { kind: "legacy", reason: "batch" },
      reply: { status: 200, errorCode: null, negotiatedRevision: "2025-11-25" },
    });
    for (const rows of [
      [initializeRow("one"), batch],
      [batch, initializeRow("one")],
    ]) {
      expect(await onlyShapeOf(...rows)).toMatchObject({ encounters: 1, requests: 2 });
    }
  });

  it("does not depend on the order of the rows", async () => {
    const rows = [
      initializeRow("one", { reporterLabel: ALICE }),
      sessionRow("one", "tools/call", { reporterLabel: ALICE }),
      sessionRow("one", "ping", { reporterLabel: ALICE }),
      modernRow({ client: { name: "Zed" } }),
      modernRow({ client: { name: "Cline" }, ...declaring({ extensions: { a: {} } }) }),
      modernRow({ client: { version: "3" } }),
    ];
    rows.push(
      // The same declaration with its keys in another order, at two depths.
      modernRow(declaring({ tasks: { list: true, requests: { sampling: 1, elicitation: 2 } } })),
      modernRow(declaring({ tasks: { requests: { elicitation: 2, sampling: 1 }, list: true } })),
    );
    const text = JSON.stringify(await reportOf(...rows));
    expect(JSON.stringify(await reportOf(...rows.toReversed()))).toBe(text);
  });
});

describe("methods", () => {
  it("gives each method its own reporters count", async () => {
    const shape = await onlyShapeOf(
      modernRow({ reporterLabel: ALICE }),
      modernRow({ reporterLabel: ALICE, method: "tools/call" }),
      modernRow({ reporterLabel: ALICE, method: "tools/call" }),
      modernRow({ reporterLabel: BOB }),
    );
    expect(shape.reporters).toBe(2);
    expect(shape.methods).toEqual({
      "tools/call": { requests: 2, reporters: 1 },
      "tools/list": { requests: 2, reporters: 2 },
    });
  });

  it("counts a method outside the list under other, and an anonymous one with no reporter", async () => {
    const shape = await onlyShapeOf(
      modernRow({ method: "acme/secret-project" }),
      modernRow({ method: { _truncated: true } }),
      modernRow({ method: "toString" }),
      modernRow({ method: "other", reporterLabel: ALICE }),
    );
    expect(shape.methods).toEqual({ other: { requests: 4, reporters: 1 } });
  });

  it("counts a request with no method only in requests", async () => {
    const shape = await onlyShapeOf(initializeRow("one"), sessionRow("one", null));
    expect(shape.methods).toEqual({ initialize: { requests: 1, reporters: 0 } });
    expect(shape.requests).toBe(2);
  });

  it("credits a call to a reporter only when it came from the session's own label", async () => {
    const shape = await onlyShapeOf(
      initializeRow("one", { reporterLabel: ALICE }),
      sessionRow("one", "tools/call", { reporterLabel: ALICE }),
      // Alice's calls again, in the session Bob opened.
      initializeRow("two", { reporterLabel: BOB }),
      sessionRow("two", "tools/call", { reporterLabel: ALICE }),
    );
    expect(shape.reporters).toBe(2);
    expect(shape.methods["tools/call"]).toEqual({ requests: 2, reporters: 1 });
  });

  it("counts a request the classifier refused only in requests", async () => {
    const refused = sessionRow("one", "tools/call", {
      reporterLabel: ALICE,
      era: null,
      classification: {
        kind: "reject",
        rung: "envelope",
        cell: "envelope-invalid",
        code: -32602,
        httpStatus: 400,
      },
    });
    const shape = await onlyShapeOf(initializeRow("one", { reporterLabel: ALICE }), refused);
    expect(shape.requests).toBe(2);
    expect(shape.methods).toEqual({ initialize: { requests: 1, reporters: 1 } });
  });

  it("takes a session's label from its initialize, so one session cannot pose as two", async () => {
    const shape = await onlyShapeOf(
      initializeRow("one", { reporterLabel: ALICE }),
      sessionRow("one", "tools/call", { reporterLabel: ALICE }),
      sessionRow("one", "tools/call", { reporterLabel: BOB }),
    );
    expect(shape.reporters).toBe(1);
    expect(shape.methods["tools/call"]).toEqual({ requests: 2, reporters: 1 });
  });
});

describe("transport facts", () => {
  it("are distributions, never a majority value", async () => {
    const rows = [
      ...Array.from({ length: 5 }, () => modernRow({ accept: "both", origin: "accepted" })),
      ...Array.from({ length: 2 }, () => modernRow({ accept: "json", origin: "absent" })),
    ];
    const { transport } = await onlyShapeOf(...rows);
    expect(transport.accepts).toEqual({ json_and_sse: 5, json_only: 2 });
    expect(transport.origin_header_present).toEqual({ true: 5, false: 2 });
  });

  it("names every Accept preference", async () => {
    const { transport } = await onlyShapeOf(
      modernRow({ accept: "sse" }),
      modernRow({ accept: "neither" }),
    );
    expect(transport.accepts).toEqual({ sse_only: 1, neither: 1 });
  });

  it("describe a legacy session by what the client did in it", async () => {
    const { transport } = await onlyShapeOf(
      initializeRow("one"),
      sessionRow("one", "notifications/initialized"),
      sessionRow("one", null, { httpMethod: "GET" }),
      initializeRow("two"),
      sessionRow("two", null, { httpMethod: "DELETE" }),
    );
    expect(transport).toEqual({
      revision_conveyed_by: { initialize: 2, protocol_version_header: 2 },
      session_id_echoed: { true: 2 },
      initialized_notification_sent: { true: 1, false: 1 },
      get_stream_attempted: { true: 1, false: 1 },
      delete_sent: { true: 1, false: 1 },
      accepts: { json_and_sse: 2 },
      origin_header_present: { false: 2 },
    });
  });

  it("claim nothing about a session whose id never came back", async () => {
    const { transport } = await onlyShapeOf(initializeRow("one"));
    expect(transport).toEqual({
      revision_conveyed_by: { initialize: 1 },
      session_id_echoed: { false: 1 },
      initialized_notification_sent: {},
      get_stream_attempted: {},
      delete_sent: {},
      accepts: { json_and_sse: 1 },
      origin_header_present: { false: 1 },
    });
  });

  it("leave the session facts out of a modern request, even one that sends a session id", async () => {
    const { transport } = await onlyShapeOf(modernRow({ encounterId: "one" }));
    expect(transport).toEqual({
      revision_conveyed_by: { request_meta: 1, protocol_version_header: 1 },
      session_id_echoed: {},
      initialized_notification_sent: {},
      get_stream_attempted: {},
      delete_sent: {},
      accepts: { json_and_sse: 1 },
      origin_header_present: { false: 1 },
    });
  });
});

describe("fellBackFromModern", () => {
  const initializeAt = (time: string, label: string | null = ALICE) =>
    initializeRow("one", { reporterLabel: label, receivedAt: at(time) });
  const rejectedAt = (time: string, overrides: Partial<Observation> = {}) =>
    rejectedModernRow({ reporterLabel: ALICE, receivedAt: at(time), ...overrides });

  it.each(["10:00:00", "10:00:30", "10:01:00"])(
    "is true when an initialize at %s follows a -32022 at 10:00:00",
    async (time) => {
      const shape = await legacyShapeOf(rejectedAt("10:00:00"), initializeAt(time));
      expect(shape?.fellBackFromModern).toBe(true);
    },
  );

  it("does not depend on row order when both arrive in the same millisecond", async () => {
    const shape = await legacyShapeOf(initializeAt("10:00:00"), rejectedAt("10:00:00"));
    expect(shape?.fellBackFromModern).toBe(true);
  });

  it("looks at the latest refusal before the session", async () => {
    const shape = await legacyShapeOf(
      rejectedAt("10:00:50"),
      initializeAt("10:01:20"),
      rejectedAt("10:00:00"),
      rejectedAt("10:02:00"),
    );
    expect(shape?.fellBackFromModern).toBe(true);
  });

  it("is true when any one of the shape's sessions fell back", async () => {
    const shape = await legacyShapeOf(
      initializeRow("two", { receivedAt: at("08:00:00") }),
      rejectedAt("10:00:00"),
      initializeAt("10:00:30"),
      initializeRow("three", { receivedAt: at("12:00:00") }),
    );
    expect(shape).toMatchObject({ encounters: 3, fellBackFromModern: true });
  });

  it.each([
    ["envelope", "envelope-invalid", -32602],
    ["era-classification", "header-body-version-mismatch", -32020],
  ] as const)("is true after a request the classifier refused at %s", async (rung, cell, code) => {
    const refused = rejectedAt("10:00:00", {
      era: null,
      classification: { kind: "reject", rung, cell, code, httpStatus: 400 },
    });
    const shape = await onlyShapeOf(refused, initializeAt("10:00:30"));
    expect(shape.fellBackFromModern).toBe(true);
  });

  it.each([
    ["era-classification", "initialize-with-modern-header", -32020],
    ["envelope", "modern-header-without-claim", -32602],
  ] as const)(
    "is unknown after a request with only a modern header: %s, %s",
    async (rung, cell, code) => {
      const refused = rejectedAt("10:00:00", {
        era: null,
        classification: { kind: "reject", rung, cell, code, httpStatus: 400 },
      });
      const shape = await onlyShapeOf(refused, initializeAt("10:00:30"));
      expect(shape.fellBackFromModern).toBe("unknown");
    },
  );

  it.each([
    ["120 seconds later", [rejectedAt("10:00:00"), initializeAt("10:02:00")]],
    ["just over 60 seconds later", [rejectedAt("10:00:00"), initializeAt("10:01:01")]],
    ["before the rejection", [rejectedAt("10:00:30"), initializeAt("10:00:00")]],
    [
      "without a label",
      [rejectedAt("10:00:00", { reporterLabel: null }), initializeAt("10:00:30", null)],
    ],
    ["from another label", [rejectedAt("10:00:00"), initializeAt("10:00:30", BOB)]],
    [
      "after a modern request that was answered",
      [modernRow({ reporterLabel: ALICE, receivedAt: at("10:00:00") }), initializeAt("10:00:30")],
    ],
    [
      "after a body that was not JSON-RPC, which claims no era",
      [
        rejectedAt("10:00:00", {
          era: null,
          classification: {
            kind: "reject",
            rung: "jsonrpc-shape",
            cell: "invalid-json-rpc-body",
            code: -32600,
            httpStatus: 400,
          },
        }),
        initializeAt("10:00:30"),
      ],
    ],
  ])("is unknown for an initialize %s", async (_when, rows) => {
    expect((await legacyShapeOf(...rows))?.fellBackFromModern).toBe("unknown");
  });

  it("is unknown for the modern shape itself", async () => {
    const { shapes } = await reportOf(rejectedAt("10:00:00"), initializeAt("10:00:30"));
    expect(shapes.find(({ era }) => era === "modern")?.fellBackFromModern).toBe("unknown");
  });
});

describe("client names", () => {
  const internal = { name: "acme-internal", title: "Acme internal tool" };

  it("withholds the name and title of an unknown client seen from one label", async () => {
    const report = await reportOf(
      modernRow({ client: internal, reporterLabel: ALICE }),
      modernRow({ client: internal, reporterLabel: ALICE }),
      modernRow({ client: internal }),
    );
    expect(report.shapes).toMatchObject([
      { clientInfo_name: null, clientInfo_title: null, clientInfo_suppressed: true },
    ]);
    expect(report.clients).toEqual([]);
    expect(JSON.stringify(report)).not.toMatch(/acme/i);
  });

  it("publishes the name and title of a client seen from two labels, across its versions", async () => {
    const { shapes } = await reportOf(
      modernRow({ client: { ...internal, version: "1" }, reporterLabel: ALICE }),
      modernRow({ client: { ...internal, version: "2" }, reporterLabel: BOB }),
    );
    expect(shapes).toHaveLength(2);
    for (const shape of shapes) {
      expect(shape).toMatchObject({
        clientInfo_name: "acme-internal",
        clientInfo_title: "Acme internal tool",
        clientInfo_suppressed: false,
        reporters: 1,
      });
    }
  });

  it("publishes a client on canimcp's list from no label at all, without its title", async () => {
    const shape = await onlyShapeOf(modernRow({ client: { title: "Alice's laptop" } }));
    expect(shape).toMatchObject({
      clientInfo_name: "claude-code",
      clientInfo_title: WITHHELD,
      clientInfo_suppressed: false,
    });
  });

  it("publishes a listed client's title once two labels sent it, for every encounter", async () => {
    const client = { title: "Claude Code" };
    const shape = await onlyShapeOf(
      modernRow({ client, reporterLabel: ALICE }),
      modernRow({ client, reporterLabel: BOB }),
      modernRow({ client }),
    );
    expect(shape).toMatchObject({ clientInfo_title: "Claude Code", encounters: 3 });
  });

  it("does not let two labels that sent the name vouch for a title only one sent", async () => {
    const report = await reportOf(
      modernRow({ client: { ...internal, title: "Alice" }, reporterLabel: ALICE }),
      modernRow({ client: { ...internal, title: null }, reporterLabel: BOB }),
      modernRow({ client: { ...internal, title: "Alice" }, reporterLabel: ALICE }),
      modernRow({ client: { ...internal, title: "Alice" } }),
    );
    expect(report.shapes.map((shape) => shape.clientInfo_title)).toEqual(
      expect.arrayContaining([null, WITHHELD]),
    );
    expect(JSON.stringify(report)).not.toContain("Alice");
  });

  it("publishes every version of the field test from no label at all", async () => {
    const sample = JSON.parse(
      readFileSync(
        path.join(import.meta.dirname, "../docs/sample-observation-report.json"),
        "utf8",
      ),
    ) as ObservationReport;
    expect(sample.shapes).toHaveLength(8);
    for (const { clientInfo_version: version } of sample.shapes) {
      if (typeof version !== "string")
        throw new Error("The field test has a version in each shape");
      const shape = await onlyShapeOf(modernRow({ client: { version } }));
      expect(shape.clientInfo_version).toBe(version);
    }
  });

  it.each(["2.1.333", "1.0.0-beta_2+build.7", "v".repeat(64), ""])(
    "publishes the version %j from no label at all",
    async (version) => {
      const shape = await onlyShapeOf(modernRow({ client: { version } }));
      expect(shape.clientInfo_version).toBe(version);
    },
  );

  it.each(["1.0 alice@acme", "/Users/alice", "1.0\n", "1.0.é", "v".repeat(65)])(
    "withholds the version %j until two labels sent it",
    async (version) => {
      const row = (reporterLabel: string | null) =>
        modernRow({ client: { version }, reporterLabel });
      const alone = await onlyShapeOf(row(ALICE), row(ALICE), row(null));
      expect(alone.clientInfo_version).toEqual(WITHHELD);
      expect((await onlyShapeOf(row(ALICE), row(BOB))).clientInfo_version).toBe(version);
    },
  );

  it("applies the version rule to a client whose name is suppressed too", async () => {
    const shape = await onlyShapeOf(modernRow({ client: { ...internal, version: "for Alice" } }));
    expect(shape).toMatchObject({ clientInfo_suppressed: true, clientInfo_version: WITHHELD });
  });

  it("does not let a title vouch for a version", async () => {
    const { shapes } = await reportOf(
      modernRow({ client: { version: "for Alice" }, reporterLabel: ALICE }),
      modernRow({ client: { title: "for Alice" }, reporterLabel: BOB }),
    );
    expect(JSON.stringify(shapes)).not.toContain("Alice");
  });

  it.each([
    ["cursor-vscode (via mcp-remote 0.18.3)", false],
    ["cursor-vscode (via mcp-remote 10.1.38-12)", false],
    ["cursor-vscode (via mcp-remote for acme)", true],
    ["cursor-vscode (via mcp-remote 0.18.3) acme", true],
    ["cursor (via mcp-remote 0.18.3)-vscode", true],
    ["cursor-vscode (via mcp-remote 27821234567.0.0)", true],
    ["acme (via mcp-remote 0.18.3)", true],
  ])("ignores only a real mcp-remote suffix: %s", async (name, suppressed) => {
    const shape = await onlyShapeOf(modernRow({ client: { name } }));
    expect(shape.clientInfo_suppressed).toBe(suppressed);
    expect(shape.clientInfo_name).toBe(suppressed ? null : name);
  });

  it("publishes a name that was not sent as null, not as suppressed, and withholds its title", async () => {
    const client = { name: null, version: null, title: "Acme internal tool" };
    const shape = await onlyShapeOf(
      modernRow({ client, reporterLabel: ALICE }),
      modernRow({ client, reporterLabel: BOB }),
    );
    expect(shape).toMatchObject({
      clientInfo_name: null,
      clientInfo_suppressed: false,
      clientInfo_version: null,
      clientInfo_title: WITHHELD,
    });
  });

  it("accepts a client that sent no clientInfo and no capabilities", async () => {
    const shape = await onlyShapeOf({
      ...modernRow({ capabilities: null, capabilitiesStoredAs: null, reporterLabel: ALICE }),
      clientInfo: null,
    });
    expect(shape).toMatchObject({
      clientInfo_name: null,
      clientInfo_suppressed: false,
      clientInfo_version: null,
      clientInfo_title: null,
      capabilities: null,
    });
  });

  it("always withholds a name too long to store, because two such names can differ", async () => {
    const client = { name: { _truncated: true as const }, title: "Acme internal tool" };
    const shape = await onlyShapeOf(
      modernRow({ client, reporterLabel: ALICE }),
      modernRow({ client, reporterLabel: BOB }),
    );
    expect(shape).toMatchObject({ clientInfo_suppressed: true, clientInfo_title: null });
  });

  it("lists the clients by name", async () => {
    const names = ["Zed", "goose", "Cline", "codex", "Codex", "arcade"];
    const { clients } = await reportOf(...names.map((name) => modernRow({ client: { name } })));
    expect(clients.map((client) => client.clientInfo_name)).toEqual([
      "Cline",
      "Codex",
      "Zed",
      "arcade",
      "codex",
      "goose",
    ]);
  });

  it("counts a client's reporters across all of its versions", async () => {
    const { clients, shapes } = await reportOf(
      modernRow({ client: { version: "1" }, reporterLabel: ALICE }),
      modernRow({ client: { version: "2" }, reporterLabel: ALICE }),
      modernRow({ client: { name: "Cline" }, reporterLabel: BOB }),
      modernRow({ client: { name: "Cline" } }),
    );
    const idsOf = (name: string) =>
      shapes.filter((shape) => shape.clientInfo_name === name).map((shape) => shape.shape_id);
    expect(clients).toEqual([
      { clientInfo_name: "Cline", reporters: 1, shape_ids: idsOf("Cline") },
      { clientInfo_name: "claude-code", reporters: 1, shape_ids: idsOf("claude-code") },
    ]);
    expect(idsOf("claude-code")).toHaveLength(2);
  });
});

describe("shape ids", () => {
  const idOf = async (...rows: Observation[]) => (await onlyShapeOf(...rows)).shape_id;

  it("are equal for shapes that differ only in a suppressed name", async () => {
    const first = modernRow({ client: { name: "acme-one", title: "One" } });
    const second = modernRow({ client: { name: "acme-two" } });
    expect(await idOf(first)).toBe(await idOf(second));
    expect((await onlyShapeOf(first, second)).encounters).toBe(2);
  });

  it.each([
    ["name", modernRow({ client: { name: "Cline" } })],
    ["version", modernRow({ client: { version: "2.1.334" } })],
    ["title", modernRow({ client: { title: "Claude Code" } })],
    ["revision", modernRow({ protocolRevision: "2026-07-29" })],
    ["era", modernRow({ era: "legacy" })],
    ["capabilities", modernRow({ capabilities: { roots: {} } })],
    ["absent capabilities", modernRow({ capabilities: null, capabilitiesStoredAs: null })],
  ])("differ when the published %s differs", async (_field, changed) => {
    expect(await idOf(changed)).not.toBe(await idOf(modernRow()));
  });

  it("hash the published fields as canonical JSON", async () => {
    const shape = await onlyShapeOf(
      modernRow(declaring({ roots: { listChanged: true }, extensions: { acme: {} } })),
    );
    const published = {
      clientInfo_name: "claude-code",
      clientInfo_suppressed: false,
      clientInfo_version: "2.1.333",
      clientInfo_title: null,
      protocol_revision: "2026-07-28",
      era: "modern",
      capabilities: { roots: { listChanged: true }, extensions: { key_paths: [] } },
    };
    const digest = createHash("sha256").update(canonicalJson(published)).digest("hex");
    expect(shape.shape_id).toBe(digest.slice(0, 16));
  });

  it("do not depend on the order capabilities were declared in", async () => {
    const tasks = "io.modelcontextprotocol/tasks";
    const ui = "io.modelcontextprotocol/ui";
    const shape = await onlyShapeOf(
      modernRow(declaring({ roots: {}, extensions: { [tasks]: {}, [ui]: {} } })),
      modernRow(declaring({ extensions: { [ui]: {}, [tasks]: {} }, roots: {} })),
    );
    expect(shape.capabilities).toEqual({
      extensions: { key_paths: [[tasks], [ui]] },
      roots: {},
    });
  });
});

describe("capabilities", () => {
  it("publishes an extension id two labels sent, and nothing below it", async () => {
    const stored = declaring({ extensions: { "io.example/ui": { secret: "x" } } });
    const report = await reportOf(
      modernRow({ ...stored, reporterLabel: ALICE }),
      modernRow({ ...stored, reporterLabel: BOB }),
    );
    expect(report.shapes).toMatchObject([
      { capabilities: { extensions: { key_paths: [["io.example/ui"]] } }, withheld_key_paths: 0 },
    ]);
    expect(JSON.stringify(report)).not.toContain("secret");
  });

  it.each(["extensions", "experimental"])(
    "withholds and counts a key under %s that one label sent",
    async (key) => {
      const stored = declaring({
        [key]: { "/Users/alice/acme-billing": {}, "io.modelcontextprotocol/tasks": {} },
      });
      const report = await reportOf(
        modernRow({ ...stored, reporterLabel: ALICE }),
        modernRow({ ...stored, reporterLabel: ALICE }),
        modernRow(stored),
      );
      expect(report.shapes).toMatchObject([
        {
          capabilities: { [key]: { key_paths: [["io.modelcontextprotocol/tasks"]] } },
          withheld_key_paths: 1,
        },
      ]);
      expect(JSON.stringify(report)).not.toContain("alice/");
    },
  );

  it("does not let a key under experimental vouch for the same key under extensions", async () => {
    const { shapes } = await reportOf(
      modernRow({ ...declaring({ extensions: { acme: {} } }), reporterLabel: ALICE }),
      modernRow({ ...declaring({ experimental: { acme: {} } }), reporterLabel: BOB }),
    );
    expect(JSON.stringify(shapes)).not.toContain("acme");
  });

  it("counts the distinct keys withheld across a shape's encounters", async () => {
    const shape = await onlyShapeOf(
      modernRow(declaring({ extensions: { one: {}, two: {} } })),
      modernRow(declaring({ extensions: { two: {} } })),
      modernRow(declaring({ extensions: {} })),
    );
    expect(shape).toMatchObject({
      encounters: 3,
      capabilities: { extensions: { key_paths: [] } },
      withheld_key_paths: 2,
    });
  });

  it("treats a top-level key the specification does not define as a key path of its own", async () => {
    const stored = declaring({ vendorThing: { secret: "x" }, roots: { listChanged: true } });
    const alone = await onlyShapeOf(modernRow({ ...stored, reporterLabel: ALICE }));
    expect(alone).toMatchObject({ withheld_key_paths: 1 });
    expect(alone.capabilities).toEqual({ roots: { listChanged: true } });

    const both = await onlyShapeOf(
      modernRow({ ...stored, reporterLabel: ALICE }),
      modernRow({ ...stored, reporterLabel: BOB }),
    );
    expect(both).toMatchObject({ withheld_key_paths: 0 });
    expect(both.capabilities).toEqual({
      roots: { listChanged: true },
      vendorThing: { key_paths: [] },
    });
  });

  it("does not extend the extension allowlist to top-level keys", async () => {
    const shape = await onlyShapeOf(modernRow(declaring({ "io.modelcontextprotocol/tasks": {} })));
    expect(shape).toMatchObject({ capabilities: {}, withheld_key_paths: 1 });
  });

  it.each(["__proto__", "_truncated"])(
    "always withholds a top-level key named %s, which the report cannot hold",
    async (key) => {
      const stored = declaring(JSON.parse(`{ "${key}": {}, "constructor": {} }`));
      const shape = await onlyShapeOf(
        modernRow({ ...stored, reporterLabel: ALICE }),
        modernRow({ ...stored, reporterLabel: BOB }),
      );
      expect(shape.withheld_key_paths).toBe(1);
      expect(shape.capabilities).toEqual({ constructor: { key_paths: [] } });
    },
  );

  it("publishes no key path for a value under extensions that is not an object", async () => {
    for (const extensions of ["free text", ["free text"]]) {
      const shape = await onlyShapeOf(modernRow(declaring({ extensions })));
      expect(shape).toMatchObject({
        capabilities: { extensions: { key_paths: [] } },
        withheld_key_paths: 0,
      });
    }
  });

  it("applies the same rule to the key list that replaces capabilities over 8 KiB", async () => {
    const shape = await onlyShapeOf(
      modernRow({
        capabilitiesStoredAs: "key-list",
        capabilities: {
          _truncated: true,
          keys: ["roots", "acme", "extensions", "acme-two"],
          keys_complete: true,
        },
      }),
    );
    expect(shape).toMatchObject({
      capabilities: { _truncated: true, keys: ["extensions", "roots"], keys_complete: false },
      withheld_key_paths: 2,
    });
  });

  it("publishes a key in that list that two labels sent, whole or listed", async () => {
    const listed = {
      capabilitiesStoredAs: "key-list" as const,
      capabilities: { _truncated: true, keys: ["vendorThing"], keys_complete: true },
    };
    const { shapes } = await reportOf(
      modernRow({ ...listed, reporterLabel: ALICE }),
      modernRow({ ...declaring({ vendorThing: {} }), reporterLabel: BOB }),
    );
    expect(shapes.map(({ capabilities }) => capabilities)).toEqual(
      expect.arrayContaining([
        { _truncated: true, keys: ["vendorThing"], keys_complete: true },
        { vendorThing: { key_paths: [] } },
      ]),
    );
  });

  it.each([true, false])("keeps a key list's own keys_complete: %s", async (complete) => {
    const shape = await onlyShapeOf(
      modernRow({
        capabilitiesStoredAs: "key-list",
        capabilities: { _truncated: true, keys: ["roots"], keys_complete: complete },
      }),
    );
    expect(shape.capabilities).toEqual({
      _truncated: true,
      keys: ["roots"],
      keys_complete: complete,
    });
  });
});

describe("keys and values under the capabilities the specification defines", () => {
  const PATH = "/Users/alice/acme";

  it("publishes every nested key a published MCP revision names, from no label at all", async () => {
    const capabilities = {
      // Named up to 2025-11-25, and no longer in 2026-07-28.
      roots: { listChanged: true },
      sampling: { context: {}, tools: {} },
      elicitation: { form: {}, url: {} },
      // Named in 2025-11-25 only.
      tasks: {
        list: {},
        cancel: {},
        requests: { elicitation: { create: {} }, sampling: { createMessage: {} } },
      },
    };
    const shape = await onlyShapeOf(modernRow(declaring(capabilities)));
    expect(shape).toMatchObject({ withheld_key_paths: 0 });
    expect(shape.capabilities).toEqual(capabilities);
  });

  it.each(["roots", "sampling", "elicitation", "tasks"])(
    "withholds and counts any other key under %s that one label sent",
    async (key) => {
      const stored = declaring({ [key]: { [PATH]: { deeper: {} }, other: true } });
      const report = await reportOf(
        modernRow({ ...stored, reporterLabel: ALICE }),
        modernRow({ ...stored, reporterLabel: ALICE }),
        modernRow(stored),
      );
      // The key below a withheld one goes with it, and is not counted again.
      expect(report.shapes).toMatchObject([{ withheld_key_paths: 2 }]);
      expect(report.shapes[0]!.capabilities).toEqual({ [key]: WITHHELD });
    },
  );

  it("keeps an object with a withheld key apart from one sent empty", async () => {
    // canimcp reads an empty elicitation as form support.
    const { shapes } = await reportOf(
      modernRow({ ...declaring({ elicitation: { acme: {} } }), reporterLabel: ALICE }),
      modernRow({ ...declaring({ elicitation: {} }), reporterLabel: BOB }),
    );
    expect(shapes.map(({ capabilities, reporters }) => ({ capabilities, reporters }))).toEqual(
      expect.arrayContaining([
        { capabilities: { elicitation: WITHHELD }, reporters: 1 },
        { capabilities: { elicitation: {} }, reporters: 1 },
      ]),
    );
  });

  it("never publishes a key a client named like the marker", async () => {
    const stored = declaring({ elicitation: { _withheld: { acme: {} } } });
    const shape = await onlyShapeOf(
      modernRow({ ...stored, reporterLabel: ALICE }),
      modernRow({ ...stored, reporterLabel: BOB }),
    );
    expect(shape).toMatchObject({ withheld_key_paths: 1 });
    expect(shape.capabilities).toEqual({ elicitation: WITHHELD });
  });

  it("publishes a nested key two labels sent in the same place", async () => {
    const stored = declaring({ elicitation: { form: { applyDefaults: true } } });
    const shape = await onlyShapeOf(
      modernRow({ ...stored, reporterLabel: ALICE }),
      modernRow({ ...stored, reporterLabel: BOB }),
    );
    expect(shape).toMatchObject({
      capabilities: { elicitation: { form: { applyDefaults: true } } },
      withheld_key_paths: 0,
    });
  });

  it.each([
    ["under another capability", { roots: { acme: {} } }, { sampling: { acme: {} } }],
    ["at another depth", { roots: { acme: {} } }, { roots: { listChanged: { acme: {} } } }],
    ["in a list", { sampling: { tools: { acme: {} } } }, { sampling: { tools: [{ acme: {} }] } }],
    ["under extensions", { roots: { acme: {} } }, { extensions: { acme: {} } }],
  ])("does not let a key vouch for the same key %s", async (_where, one, other) => {
    const { shapes } = await reportOf(
      modernRow({ ...declaring(one), reporterLabel: ALICE }),
      modernRow({ ...declaring(other), reporterLabel: BOB }),
    );
    expect(JSON.stringify(shapes)).not.toContain("acme");
  });

  it("names a key only where the specification has it", async () => {
    const shape = await onlyShapeOf(
      modernRow(
        declaring({ roots: { tools: {}, constructor: {} }, sampling: { listChanged: true } }),
      ),
    );
    expect(shape).toMatchObject({ withheld_key_paths: 3 });
    expect(shape.capabilities).toEqual({ roots: WITHHELD, sampling: WITHHELD });
  });

  it("applies the rule to keys inside a list, wherever they are in it", async () => {
    const sent = (...tools: unknown[]) => declaring({ sampling: { tools } });
    const alone = await onlyShapeOf(modernRow(sent({ [PATH]: 1 }, true)));
    expect(alone).toMatchObject({
      capabilities: { sampling: { tools: [WITHHELD, true] } },
      withheld_key_paths: 1,
    });

    const { shapes } = await reportOf(
      modernRow({ ...sent({ mode: true }), reporterLabel: ALICE }),
      modernRow({ ...sent(true, { mode: true }), reporterLabel: BOB }),
    );
    expect(shapes.map(({ withheld_key_paths }) => withheld_key_paths)).toEqual([0, 0]);
  });

  it("never publishes a string or number stored before the probe reduced them", async () => {
    const row = modernRow({
      reporterLabel: ALICE,
      capabilities: { roots: { listChanged: PATH }, sampling: { tools: [27821234567, "number"] } },
    });
    const report = await reportOf(row);
    expect(report.shapes[0]!.capabilities).toEqual({
      roots: { listChanged: "string" },
      sampling: { tools: ["number", "number"] },
    });
  });

  it("reads the marker an older row holds for a long string as a string", async () => {
    const marker = { _truncated: true };
    const capabilities = { roots: { listChanged: marker, note: marker }, sampling: {} };
    const alone = await onlyShapeOf(modernRow({ capabilities, reporterLabel: ALICE }));
    // Only `note` is a key the client sent and the specification does not name.
    expect(alone).toMatchObject({ withheld_key_paths: 1 });
    expect(alone.capabilities).toEqual({
      roots: { listChanged: "string", ...WITHHELD },
      sampling: {},
    });

    const both = await onlyShapeOf(
      modernRow({ capabilities, reporterLabel: ALICE }),
      modernRow({ capabilities, reporterLabel: BOB }),
    );
    expect(both.capabilities).toEqual({
      roots: { listChanged: "string", note: "string" },
      sampling: {},
    });
  });

  it("reads only that exact marker as a string", async () => {
    const capabilities = { roots: { listChanged: { _truncated: true, more: true } } };
    const shape = await onlyShapeOf(modernRow({ capabilities }));
    expect(shape.capabilities).toEqual({ roots: { listChanged: WITHHELD } });
    const off = { roots: { listChanged: { _truncated: false } } };
    expect((await onlyShapeOf(modernRow({ capabilities: off }))).withheld_key_paths).toBe(1);
  });

  it("holds a key named __proto__ that two labels sent as an ordinary key", async () => {
    const stored = declaring(JSON.parse('{"roots":{"__proto__":{"x":true}}}'));
    const shape = await onlyShapeOf(
      modernRow({ ...stored, reporterLabel: ALICE }),
      modernRow({ ...stored, reporterLabel: BOB }),
    );
    expect(JSON.stringify(shape.capabilities)).toBe('{"roots":{"__proto__":{"x":true}}}');
  });
});

describe("declarations the report cannot hold", () => {
  it.each([
    ["a revision that is not a date", modernRow({ protocolRevision: "acme-secret" })],
    ["a revision that starts like a date", modernRow({ protocolRevision: "2026-07-28-acme" })],
    ["a revision that ends like a date", modernRow({ protocolRevision: "acme-2026-07-28" })],
    ["a revision that is not a real date", modernRow({ protocolRevision: "9999-99-99" })],
    [
      "a defined capability nested thousands deep",
      modernRow(declaring({ roots: { x: JSON.parse("[".repeat(3000) + "]".repeat(3000)) } })),
    ],
    [
      "a defined capability nested past 16 levels",
      modernRow(declaring({ roots: JSON.parse('{"a":'.repeat(17) + "1" + "}".repeat(17)) })),
    ],
    [
      "a labelled declaration nested thousands deep",
      modernRow({
        ...declaring({ roots: { x: JSON.parse("[".repeat(3000) + "]".repeat(3000)) } }),
        reporterLabel: ALICE,
      }),
    ],
    [
      "an older row's marker for a whole defined capability",
      modernRow({ capabilities: { roots: { _truncated: true } } }),
    ],
    ["no revision", modernRow({ protocolRevision: null })],
    ["a version that is not a string", modernRow({ client: { version: { _type: "number" } } })],
    ["a name that is not a string", modernRow({ client: { name: { _type: "object" } } })],
    ["a title that is not a string", modernRow({ client: { title: { _type: "array" } } })],
    ["capabilities that are not an object", modernRow(declaring("acme"))],
    ["a defined capability that is not an object", modernRow(declaring({ roots: "acme" }))],
    ["a defined capability that is a list", modernRow(declaring({ tasks: ["acme"] }))],
  ])("leaves out an encounter with %s, and keeps the rest", async (_what, row) => {
    const shape = await onlyShapeOf(row, modernRow());
    expect(shape.encounters).toBe(1);
    expect(shape.clientInfo_version).toBe("2.1.333");
  });

  it("keeps a null inside a defined capability", async () => {
    const roots = { listChanged: null };
    const row = modernRow({ ...declaring({ roots }), reporterLabel: ALICE });
    expect((await onlyShapeOf(row)).capabilities).toEqual({ roots });
  });

  it("keeps a defined capability nested 16 levels deep", async () => {
    const roots = JSON.parse('{"a":'.repeat(16) + "true" + "}".repeat(16));
    const shape = await onlyShapeOf(
      modernRow({ ...declaring({ roots }), reporterLabel: ALICE }),
      modernRow({ ...declaring({ roots }), reporterLabel: BOB }),
    );
    expect(shape.capabilities).toEqual({ roots });
  });

  it("keeps an empty string and a string too long to store", async () => {
    const shape = await onlyShapeOf(
      modernRow({ client: { version: "", title: { _truncated: true } } }),
    );
    expect(shape).toMatchObject({
      clientInfo_version: "",
      clientInfo_title: { _truncated: true },
    });
  });

  it("refuses to return an invalid report, without quoting client text", async () => {
    // Over 200 characters, so two labels must send it to reach the schema.
    const client = { version: "acme-secret".repeat(20) };
    const rows = [ALICE, BOB].map((reporterLabel) => modernRow({ client, reporterLabel }));
    const failure = buildReport(rows, CONTEXT);
    await expect(failure).rejects.toThrow("shapes.0.clientInfo_version");
    await expect(failure).rejects.not.toThrow("acme");
  });
});

describe("rows the probe itself stored", () => {
  it("become one legacy shape and one modern shape", async () => {
    const harness = createHarness();
    const opened = await harness.serve(legacyInitialize());
    const sessionId = opened.headers.get("mcp-session-id")!;
    await opened.text();
    await (await harness.serve(legacyRequest("tools/list", {}, { sessionId }))).text();
    await (await harness.serve(modernRequest("tools/list", {}))).text();
    await harness.settle();

    const { shapes } = await reportOf(...harness.store.rows());
    expect(shapes).toHaveLength(2);
    expect(shapes.find(({ era }) => era === "legacy")).toMatchObject({
      clientInfo_suppressed: true,
      clientInfo_version: "0.9.0",
      protocol_revision: "2025-06-18",
      capabilities: { roots: { listChanged: true } },
      encounters: 1,
      requests: 2,
      transport: { session_id_echoed: { true: 1 } },
    });
    expect(shapes.find(({ era }) => era === "modern")).toMatchObject({
      clientInfo_version: "1.2.3",
      encounters: 1,
      requests: 1,
    });
  });
});
