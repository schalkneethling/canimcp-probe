import { describe, expect, it } from "vitest";
import type { ProbeRecord } from "../src/probe.ts";
import { FIELD_LOG_MARKER, fieldLogLine } from "../src/field-log.ts";
import {
  factsOf,
  groupSequences,
  parseFieldLog,
  renderMarkdown,
  type ClientFacts,
} from "../scripts/field-summary.ts";
import fixture from "./fixtures/field-log-sample.log?raw";
import { createHarness, jsonPost, legacyInitializeBody } from "./helpers.ts";

// The fixture holds invented clients (names start with "fixture-"); it is test
// data, not a record of any real client.

function factsByName(): Map<string, ClientFacts> {
  const sequences = groupSequences(parseFieldLog(fixture));
  return new Map(sequences.map((sequence) => [factsOf(sequence).name, factsOf(sequence)]));
}

describe("parseFieldLog", () => {
  it("keeps only field-log lines and skips banner and other JSON lines", () => {
    const entries = parseFieldLog(fixture);
    expect(entries).toHaveLength(15);
    expect(entries.every((entry) => entry.fieldLog === 1)).toBe(true);
  });

  it("finds a field-log line that has a prefix in front of it", () => {
    const line = `[wrangler:info] ${fieldLogLine(emptyRecord(), { receivedAt: "2026-11-21T10:00:00.000Z", path: "/mcp" })}`;
    expect(parseFieldLog(line)).toHaveLength(1);
  });

  it("skips a marked line whose headers, declared, classification or reply is null", () => {
    for (const key of ["headers", "declared", "classification", "reply"]) {
      const entry = JSON.parse(
        entryLine({ timestamp: "2026-11-21T10:00:00.000Z", userAgent: "u/1" }),
      ) as Record<string, unknown>;
      entry[key] = null;
      expect(parseFieldLog(JSON.stringify(entry)), key).toEqual([]);
    }
  });

  it("skips a marked line whose sections are empty objects, and still renders the next valid line", () => {
    const empty = JSON.stringify({
      fieldLog: 1,
      timestamp: "2026-11-21T10:00:00.000Z",
      method: "POST",
      path: "/mcp",
      headers: {},
      declared: {},
      classification: {},
      reply: {},
    });
    const valid = entryLine({
      timestamp: "2026-11-21T10:00:01.000Z",
      userAgent: "u/1",
      name: "ok",
    });
    const entries = parseFieldLog([empty, valid].join("\n"));
    expect(entries).toHaveLength(1);
    expect(renderMarkdown(groupSequences(entries))).toContain("- ok");
  });

  it("skips a marked line that is not valid JSON", () => {
    expect(parseFieldLog(`${FIELD_LOG_MARKER}"timestamp":`)).toEqual([]);
  });

  it("reads a line the Worker's own builder wrote", async () => {
    const harness = createHarness({ mintSessionId: () => "round-trip-session" });
    await (await harness.serve(jsonPost(legacyInitializeBody("2025-06-18", {})))).text();
    await harness.settle();
    const line = fieldLogLine(harness.records[0]!, {
      receivedAt: "2026-11-21T10:00:00.000Z",
      path: "/mcp",
    });
    expect(line.startsWith(FIELD_LOG_MARKER)).toBe(true);
    const [entry] = parseFieldLog(line);
    expect(entry?.reply.mintedSessionId).toBe("round-trip-session");
    expect(entry?.declared.clientInfo).toEqual({ name: "spike-client", version: "1.2.3" });
  });
});

describe("groupSequences", () => {
  it("separates the four fixture clients and keeps each one's requests in time order", () => {
    const sequences = groupSequences(parseFieldLog(fixture));
    const sizes = Object.fromEntries(
      sequences.map((sequence) => [factsOf(sequence).name, sequence.entries.length]),
    );
    expect(sizes).toEqual({
      "fixture-legacy-client": 5,
      "fixture-modern-client": 3,
      "fixture-fallback-client": 3,
      "fixture-browser-client": 4,
    });
    for (const sequence of sequences) {
      const times = sequence.entries.map((entry) => entry.timestamp);
      expect(times).toEqual([...times].sort());
    }
  });

  it("joins a request to a sequence by an echoed session id even when the user agent differs", () => {
    const lines = [
      entryLine({
        timestamp: "2026-11-21T10:00:00.000Z",
        userAgent: "proxy/1",
        mint: "s-1",
        name: "end-client",
      }),
      entryLine({ timestamp: "2026-11-21T10:00:01.000Z", userAgent: "other/2", sessionId: "s-1" }),
    ].join("\n");
    expect(groupSequences(parseFieldLog(lines))).toHaveLength(1);
  });

  it("joins a session-less request to the most recently active sequence, not the most recently created", () => {
    const lines = [
      entryLine({
        timestamp: "2026-11-21T10:00:00.000Z",
        userAgent: "u/1",
        name: "a",
        mint: "s-a",
      }),
      entryLine({
        timestamp: "2026-11-21T10:00:01.000Z",
        userAgent: "u/1",
        name: "b",
        mint: "s-b",
      }),
      entryLine({ timestamp: "2026-11-21T10:00:02.000Z", userAgent: "u/1", sessionId: "s-a" }),
      entryLine({ timestamp: "2026-11-21T10:00:03.000Z", userAgent: "u/1", method: "GET" }),
    ].join("\n");
    const sizes = groupSequences(parseFieldLog(lines)).map((sequence) => [
      factsOf(sequence).name,
      sequence.entries.length,
    ]);
    expect(sizes).toEqual([
      ["a", 3],
      ["b", 1],
    ]);
  });

  it("starts a new sequence after a gap of more than five minutes", () => {
    const lines = [
      entryLine({ timestamp: "2026-11-21T10:00:00.000Z", userAgent: "same/1", name: "c" }),
      entryLine({ timestamp: "2026-11-21T10:06:00.000Z", userAgent: "same/1", name: "c" }),
    ].join("\n");
    expect(groupSequences(parseFieldLog(lines))).toHaveLength(2);
  });

  it("treats the same name at two versions as two sequences", () => {
    const lines = [
      entryLine({
        timestamp: "2026-11-21T10:00:00.000Z",
        userAgent: "same/1",
        name: "c",
        version: "1",
      }),
      entryLine({
        timestamp: "2026-11-21T10:00:01.000Z",
        userAgent: "same/1",
        name: "c",
        version: "2",
      }),
    ].join("\n");
    expect(groupSequences(parseFieldLog(lines))).toHaveLength(2);
  });
});

describe("factsOf", () => {
  it("reads a legacy client", () => {
    const facts = factsByName().get("fixture-legacy-client")!;
    expect(facts).toMatchObject({
      userAgent: "fixture-legacy-client/1.0.0",
      protocolRevisionSent: "2025-06-18",
      conveyedBy: "initialize, MCP-Protocol-Version header",
      clientInfo: '{"name":"fixture-legacy-client","version":"1.0.0"}',
      capabilities: '{"roots":{"listChanged":true},"sampling":{}}',
      discoverFirst: "no",
      getStream: "attempted, not opened (answered 405)",
      sessionIdEchoed: "yes",
      initializedSent: "yes",
      deleteSent: "yes",
      accept: "application/json, text/event-stream (JSON and SSE)",
      origin: "absent",
      optionsFirst: "no",
      sent20260728: "no",
      erasSeen: "legacy",
      fellBack: "no",
    });
  });

  it("reads a modern client", () => {
    const facts = factsByName().get("fixture-modern-client")!;
    expect(facts).toMatchObject({
      protocolRevisionSent: "2026-07-28",
      conveyedBy: "per-request _meta, MCP-Protocol-Version header",
      clientInfo: '{"name":"fixture-modern-client","version":"2.0.0"}',
      capabilities: '{"elicitation":{}}',
      discoverFirst: "yes",
      getStream: "no",
      sessionIdEchoed: "absent (no session id was minted)",
      initializedSent: "no",
      deleteSent: "no",
      sent20260728: "yes",
      erasSeen: "modern",
      fellBack: "no",
    });
  });

  it("reads a client that falls back", () => {
    const facts = factsByName().get("fixture-fallback-client")!;
    expect(facts).toMatchObject({
      protocolRevisionSent: "2027-01-01, 2025-03-26",
      conveyedBy: "initialize, per-request _meta, MCP-Protocol-Version header",
      discoverFirst: "yes",
      sessionIdEchoed: "no",
      sent20260728: "no",
      erasSeen: "legacy",
      fellBack: "yes",
      origin: "absent",
    });
  });

  it("reads a browser client with an OPTIONS preflight", () => {
    const facts = factsByName().get("fixture-browser-client")!;
    expect(facts).toMatchObject({
      origin: "https://fixture-browser-client.example.test",
      optionsFirst: "yes",
      getStream: "attempted, not opened (answered 405)",
      sessionIdEchoed: "yes",
      protocolRevisionSent: "2025-03-26",
    });
    expect(facts.capabilities).toBe("{}");
  });

  it("writes the word absent, never an empty string, for every missing value", () => {
    const lines = [
      entryLine({ timestamp: "2026-11-21T10:00:00.000Z", userAgent: null, method: "GET" }),
    ].join("\n");
    const [sequence] = groupSequences(parseFieldLog(lines));
    const facts = factsOf(sequence!);
    for (const [key, value] of Object.entries(facts)) {
      expect(value, key).not.toBe("");
    }
    expect(facts).toMatchObject({
      name: "absent",
      userAgent: "absent",
      protocolRevisionSent: "absent",
      conveyedBy: "absent",
      clientInfo: "absent",
      capabilities: "absent",
      discoverFirst: "absent",
      accept: "absent",
      origin: "absent",
    });
  });

  it("reports a GET stream as opened only when the probe answered it with a 2xx status", () => {
    const get = JSON.parse(
      entryLine({ timestamp: "2026-11-21T10:00:00.000Z", userAgent: "g/1", method: "GET" }),
    ) as { reply: { status: number } };
    get.reply.status = 200;
    const [sequence] = groupSequences(parseFieldLog(JSON.stringify(get)));
    expect(factsOf(sequence!).getStream).toBe("yes");
  });

  it("does not report a preflight's Accept header as the client's preference", () => {
    const options = JSON.parse(
      entryLine({ timestamp: "2026-11-21T10:00:00.000Z", userAgent: "b/1", method: "OPTIONS" }),
    ) as { headers: { accept: string } };
    options.headers.accept = "*/*";
    const [sequence] = groupSequences(parseFieldLog(JSON.stringify(options)));
    expect(factsOf(sequence!).accept).toBe("absent (only OPTIONS arrived)");
  });

  it("does not count a GET, DELETE or OPTIONS as a legacy era, because the SDK routes them by HTTP method", () => {
    const modernPost = JSON.parse(
      entryLine({ timestamp: "2026-11-21T10:00:00.000Z", userAgent: "m/1" }),
    ) as Record<string, unknown>;
    modernPost["classification"] = {
      kind: "modern",
      messageKind: "request",
      era: "modern",
      revision: "2026-07-28",
    };
    const get = JSON.parse(
      entryLine({ timestamp: "2026-11-21T10:00:01.000Z", userAgent: "m/1", method: "GET" }),
    ) as Record<string, unknown>;
    get["classification"] = { kind: "legacy", reason: "http-method" };
    const lines = [JSON.stringify(modernPost), JSON.stringify(get)].join("\n");
    const [sequence] = groupSequences(parseFieldLog(lines));
    expect(factsOf(sequence!).erasSeen).toBe("modern");
  });
});

describe("renderMarkdown", () => {
  const markdown = renderMarkdown(groupSequences(parseFieldLog(fixture)));

  it("lists each request with a timestamp accurate to the second and the seconds since the first", () => {
    // The fallback client: unsupported revision at :02, legacy initialize at :03, tools/call at :04.
    expect(markdown).toContain("| 1 | 2026-11-21T10:00:02Z | +0 s | POST | server/discover |");
    expect(markdown).toContain("| 2 | 2026-11-21T10:00:03Z | +1 s | POST | initialize |");
    expect(markdown).toContain("| 3 | 2026-11-21T10:00:04Z | +2 s | POST | tools/call |");
  });

  it("shows the reply status and error code of a rejected request", () => {
    expect(markdown).toContain("400 (-32022)");
  });

  it("has a summary table with one row per client, and the list of clientInfo names", () => {
    expect(markdown).toMatch(/\| fixture-browser-client \|/);
    expect(markdown).toContain("## clientInfo names seen");
    expect(markdown).toContain("- fixture-legacy-client");
  });

  it("contains no blank table cells", () => {
    for (const line of markdown.split("\n").filter((l) => l.startsWith("|"))) {
      expect(line, line).not.toMatch(/\|\s*\|/);
    }
  });

  it("escapes a pipe character inside a value", () => {
    const lines = entryLine({
      timestamp: "2026-11-21T10:00:00.000Z",
      userAgent: "weird|agent/1",
      name: "a|b",
    });
    expect(renderMarkdown(groupSequences(parseFieldLog(lines)))).toContain("a\\|b");
  });
});

function emptyRecord(): ProbeRecord {
  return {
    httpMethod: "GET",
    rawBody: null,
    headers: {
      protocolVersion: null,
      mcpMethod: null,
      mcpName: null,
      sessionId: null,
      origin: null,
      accept: null,
      userAgent: null,
      contentType: null,
    },
    declared: {
      method: null,
      envelopeProtocolVersion: null,
      initializeProtocolVersion: null,
      clientInfo: null,
      clientCapabilities: null,
    },
    classification: { kind: "unparsed", why: "empty-body" },
    reply: { status: 405, errorCode: null, negotiatedProtocolVersion: null, mintedSessionId: null },
  };
}

type LineOptions = {
  timestamp: string;
  userAgent: string | null;
  method?: string;
  name?: string;
  version?: string;
  sessionId?: string;
  mint?: string;
};

function entryLine(options: LineOptions): string {
  const record = emptyRecord();
  record.httpMethod = options.method ?? "POST";
  record.headers.userAgent = options.userAgent;
  record.headers.sessionId = options.sessionId ?? null;
  if (options.name !== undefined) {
    record.declared.method = "initialize";
    record.declared.initializeProtocolVersion = "2025-06-18";
    record.declared.clientInfo = { name: options.name, version: options.version ?? "0" };
  }
  record.reply.mintedSessionId = options.mint ?? null;
  return fieldLogLine(record, { receivedAt: options.timestamp, path: "/mcp" });
}
