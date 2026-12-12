import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fieldLogLine, isFieldLogEnabled, isFieldLogRequest } from "../src/field-log.ts";
import worker from "../src/worker.ts";
import {
  BOTH_ACCEPT,
  createHarness,
  jsonPost,
  legacyInitializeBody,
  legacyToolsCallBody,
} from "./helpers.ts";

const RECEIVED_AT = "2026-11-21T10:00:00.123Z";
const SECRET_ARGUMENT = "ARGUMENT-VALUE-MUST-NOT-LEAK";
const SECRET_TOKEN = "Bearer TOKEN-MUST-NOT-LEAK";
const SECRET_COOKIE = "session=COOKIE-MUST-NOT-LEAK";

describe("field-log line", () => {
  it("holds the allow-listed fields and nothing from the body or other headers", async () => {
    const harness = createHarness({ mintSessionId: () => "minted-session-1" });
    const response = await harness.serve(
      jsonPost(legacyInitializeBody("2025-06-18", { roots: { listChanged: true }, foo: {} }), {
        "user-agent": "fixture-agent/1.0",
        origin: "https://inspector.example.test",
        authorization: SECRET_TOKEN,
        cookie: SECRET_COOKIE,
        "x-other": "OTHER-HEADER-MUST-NOT-LEAK",
      }),
    );
    await response.text();
    await harness.settle();

    const line = fieldLogLine(harness.records[0]!, { receivedAt: RECEIVED_AT, path: "/mcp" });

    // One physical line, so a script can read the log line by line.
    expect(line).not.toContain("\n");
    expect(JSON.parse(line)).toEqual({
      fieldLog: 1,
      timestamp: RECEIVED_AT,
      method: "POST",
      path: "/mcp",
      headers: {
        protocolVersion: null,
        mcpMethod: null,
        mcpName: null,
        sessionId: null,
        origin: "https://inspector.example.test",
        accept: BOTH_ACCEPT,
        userAgent: "fixture-agent/1.0",
        contentType: "application/json",
      },
      declared: {
        method: "initialize",
        envelopeProtocolVersion: null,
        initializeProtocolVersion: "2025-06-18",
        clientInfo: { name: "spike-client", version: "1.2.3" },
        clientCapabilities: { roots: { listChanged: true }, foo: {} },
      },
      classification: { kind: "legacy", reason: "initialize", requestedVersion: "2025-06-18" },
      reply: {
        status: 200,
        errorCode: null,
        negotiatedProtocolVersion: "2025-06-18",
        mintedSessionId: "minted-session-1",
      },
    });
    expect(line).not.toContain("OTHER-HEADER-MUST-NOT-LEAK");
  });

  it("never holds an Authorization header, a Cookie header or a tool-call argument", async () => {
    const harness = createHarness();
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "spike_echo", arguments: { note: SECRET_ARGUMENT } },
    });
    const response = await harness.serve(
      jsonPost(body, { authorization: SECRET_TOKEN, cookie: SECRET_COOKIE }),
    );
    await response.text();
    await harness.settle();

    const record = harness.records[0]!;
    // Guard: the record does hold the argument (as rawBody), so the absence
    // below comes from the line builder, not from the input.
    expect(record.rawBody).toContain(SECRET_ARGUMENT);

    const line = fieldLogLine(record, { receivedAt: RECEIVED_AT, path: "/mcp" });
    expect(line).not.toContain(SECRET_ARGUMENT);
    expect(line).not.toContain("TOKEN-MUST-NOT-LEAK");
    expect(line).not.toContain("COOKIE-MUST-NOT-LEAK");
    expect(line).not.toMatch(/authorization|cookie|rawBody|arguments/i);
    expect(JSON.parse(line).declared.method).toBe("tools/call");
  });
});

describe("isFieldLogEnabled", () => {
  it("is on only when FIELD_LOG is the string 1", () => {
    expect(isFieldLogEnabled({ FIELD_LOG: "1" })).toBe(true);
    expect(isFieldLogEnabled({})).toBe(false);
    expect(isFieldLogEnabled({ FIELD_LOG: "" })).toBe(false);
    expect(isFieldLogEnabled({ FIELD_LOG: "0" })).toBe(false);
  });
});

describe("isFieldLogRequest", () => {
  const on = { FIELD_LOG: "1" };

  it("is on for /mcp on a loopback hostname when FIELD_LOG is 1", () => {
    for (const host of ["localhost:8787", "127.0.0.1:8787", "[::1]:8787"]) {
      expect(isFieldLogRequest(new URL(`http://${host}/mcp`), on), host).toBe(true);
    }
  });

  it("is off for any other hostname, so a deploy that sets FIELD_LOG logs nothing", () => {
    expect(isFieldLogRequest(new URL("https://probe.example.workers.dev/mcp"), on)).toBe(false);
    expect(isFieldLogRequest(new URL("https://localhost.example.test/mcp"), on)).toBe(false);
  });

  it("is off for other paths and when FIELD_LOG is not 1", () => {
    expect(isFieldLogRequest(new URL("http://localhost:8787/mcp-d1"), on)).toBe(false);
    expect(isFieldLogRequest(new URL("http://localhost:8787/mcp"), {})).toBe(false);
  });
});

// FIELD_LOG is not in wrangler.jsonc, so the generated Env type does not know
// it; Object.assign adds it without an excess-property error.
function withFieldLog(base: Env): Env {
  return Object.assign({}, base, { FIELD_LOG: "1" });
}

describe("the Worker in field-log mode", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function serveOnWorker(
    request: Request<unknown, IncomingRequestCfProperties>,
    fieldLog: boolean,
  ): Promise<string[]> {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
    const ctx = createExecutionContext();
    const workerEnv = fieldLog ? withFieldLog(env) : env;
    const response = await worker.fetch(request, workerEnv, ctx);
    await response.text();
    await waitOnExecutionContext(ctx);
    return lines.filter((line) => line.includes('"fieldLog"'));
  }

  const base = "http://localhost:8787/mcp";

  it("logs one line for a POST, with the arrival time and the path", async () => {
    const before = Date.now();
    const lines = await serveOnWorker(
      new Request(base, {
        method: "POST",
        headers: { "content-type": "application/json", accept: BOTH_ACCEPT },
        body: legacyToolsCallBody("spike_echo"),
      }),
      true,
    );
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!);
    expect(entry).toMatchObject({ fieldLog: 1, method: "POST", path: "/mcp" });
    expect(entry.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Date.parse(entry.timestamp)).toBeGreaterThanOrEqual(before - 1000);
  });

  for (const method of ["GET", "DELETE", "OPTIONS"]) {
    it(`logs a ${method} request, with its Origin and reply status`, async () => {
      const lines = await serveOnWorker(
        new Request(base, {
          method,
          headers: {
            origin: "https://inspector.example.test",
            accept: "text/event-stream",
            "user-agent": "fixture-agent/1.0",
          },
        }),
        true,
      );
      expect(lines).toHaveLength(1);
      const entry = JSON.parse(lines[0]!);
      expect(entry.method).toBe(method);
      expect(entry.headers.origin).toBe("https://inspector.example.test");
      expect(entry.headers.userAgent).toBe("fixture-agent/1.0");
      expect(entry.declared.method).toBeNull();
      // The SDK answers these with a non-2xx; the log records whatever it was.
      expect(typeof entry.reply.status).toBe("number");
      expect(entry.reply.status).not.toBe(0);
    });
  }

  it("keeps the OPTIONS answer at 405 with no CORS headers", async () => {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request(base, { method: "OPTIONS", headers: { origin: "https://x.example.test" } }),
      withFieldLog(env),
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(405);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("logs a request that the probe itself rejects, such as invalid JSON", async () => {
    const lines = await serveOnWorker(
      new Request(base, {
        method: "POST",
        headers: { "content-type": "application/json", accept: BOTH_ACCEPT },
        body: '{"jsonrpc":',
      }),
      true,
    );
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      reply: { status: 400 },
      classification: { kind: "unparsed", why: "invalid-json" },
    });
  });

  it("writes nothing when FIELD_LOG is not set", async () => {
    const lines = await serveOnWorker(
      new Request(base, {
        method: "POST",
        headers: { "content-type": "application/json", accept: BOTH_ACCEPT },
        body: legacyToolsCallBody("spike_echo"),
      }),
      false,
    );
    expect(lines).toEqual([]);
  });

  it("writes nothing for a request to a non-loopback hostname, even with FIELD_LOG set", async () => {
    const lines = await serveOnWorker(
      new Request("https://probe.example.workers.dev/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: BOTH_ACCEPT },
        body: legacyToolsCallBody("spike_echo"),
      }),
      true,
    );
    expect(lines).toEqual([]);
  });

  it("does not log a query string, because the line holds the path only", async () => {
    const lines = await serveOnWorker(
      new Request(`${base}?token=QUERY-MUST-NOT-LEAK`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: BOTH_ACCEPT },
        body: legacyToolsCallBody("spike_echo"),
      }),
      true,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("QUERY-MUST-NOT-LEAK");
  });

  it("does not log requests to other paths", async () => {
    const lines = await serveOnWorker(new Request("http://localhost:8787/__runtime"), true);
    expect(lines).toEqual([]);
  });
});
