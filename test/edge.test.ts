import { describe, expect, it } from "vite-plus/test";
import {
  BOTH_ACCEPT,
  createHarness,
  describeObservationCall,
  modernEnvelope,
  ORIGIN,
  post,
  serialisedStore,
} from "./helpers.ts";

const jsonRpcError = (code: number) =>
  expect.objectContaining({ jsonrpc: "2.0", id: null, error: expect.objectContaining({ code }) });

/** A valid JSON body of exactly `size` bytes: a tools/list request padded in `params`. */
function bodyOfSize(size: number): string {
  const make = (padding: string) =>
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { _meta: modernEnvelope(), padding },
    });
  return make("p".repeat(size - make("").length));
}

describe("routing", () => {
  it("answers an unknown path with 404 and a -32601 body, and stores nothing", async () => {
    const harness = createHarness();
    const response = await harness.serve(post("/unknown", "{}"));
    await harness.settle();

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(jsonRpcError(-32601));
    expect(harness.store.rows()).toHaveLength(0);
  });

  it("answers a wrong Content-Type with 415 without reading the body", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      post("/mcp", "not json", { "content-type": "text/plain" }),
    );
    await harness.settle();

    expect(response.status).toBe(415);
    expect(harness.handlerCalls).toBe(0);
    const [row] = harness.store.rows();
    expect(row?.reply).toEqual({ status: 415, errorCode: -32000, negotiatedRevision: null });
    expect(row?.classification).toEqual({ kind: "edge", why: "unsupported-media-type" });
  });

  it.each(["GET", "DELETE"])(
    "answers %s with 405 and Allow: POST, and records it as a row of its own",
    async (method) => {
      const harness = createHarness();
      const response = await harness.serve(new Request(`${ORIGIN}/mcp`, { method }));
      await harness.settle();

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(harness.store.rows()).toMatchObject([
        { httpMethod: method, classification: { kind: "legacy", reason: "http-method" } },
      ]);
    },
  );

  it("serves a valid reporter label and records it", async () => {
    const harness = createHarness();
    const response = await harness.serve(describeObservationCall({ path: "/mcp/r/my_label-01" }));
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(harness.store.rows()[0]?.reporterLabel).toBe("my_label-01");
  });

  it.each(["short", "has.a.dot", "x".repeat(33)])(
    "treats the label %s as absent and still serves the request",
    async (label) => {
      const harness = createHarness();
      const response = await harness.serve(describeObservationCall({ path: `/mcp/r/${label}` }));
      await response.text();
      await harness.settle();

      expect(response.status).toBe(200);
      const [row] = harness.store.rows();
      expect(row?.reporterLabel).toBeNull();
      expect(serialisedStore(harness.store)).not.toContain(label);
    },
  );

  const labelStoredFor = async (path: string, header: string) => {
    const harness = createHarness();
    const response = await harness.serve(
      describeObservationCall({ path, headers: { "Reporter-Label": header } }),
    );
    await response.text();
    await harness.settle();
    expect(response.status).toBe(200);
    expect(harness.store.rows()).toHaveLength(1);
    return harness.store.rows()[0]?.reporterLabel;
  };

  it("records a reporter label sent in the Reporter-Label header", async () => {
    expect(await labelStoredFor("/mcp", "my_label-01")).toBe("my_label-01");
  });

  it.each(["", "short", "has.a.dot", "x".repeat(33), "label-aaaa, label-bbbb"])(
    "treats the header value %j as absent and still serves the request",
    async (header) => {
      expect(await labelStoredFor("/mcp", header)).toBeNull();
    },
  );

  it("uses the header when the path carries another label", async () => {
    expect(await labelStoredFor("/mcp/r/label-path", "label-header")).toBe("label-header");
  });

  it("uses the path when the header's label is malformed", async () => {
    expect(await labelStoredFor("/mcp/r/label-path", "short")).toBe("label-path");
  });
});

describe("Origin", () => {
  it("refuses a disallowed Origin with 403 and keeps no trace of its value", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      describeObservationCall({ headers: { origin: "https://evil.example" } }),
    );
    await harness.settle();

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(jsonRpcError(-32000));
    expect(harness.handlerCalls).toBe(0);
    const [row] = harness.store.rows();
    expect(row?.origin).toBe("rejected");
    expect(serialisedStore(harness.store)).not.toContain("evil.example");
  });

  it("serves an allowed Origin and adds the CORS response headers", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      describeObservationCall({ headers: { origin: "http://localhost:6274" } }),
    );
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:6274");
    expect(response.headers.get("access-control-expose-headers")).toBe(
      "mcp-session-id, retry-after",
    );
    expect(response.headers.get("vary")).toContain("Origin");
    expect(harness.store.rows()[0]?.origin).toBe("accepted");
    expect(serialisedStore(harness.store)).not.toContain("6274");
  });

  it("records an absent Origin as absent and adds no CORS headers", async () => {
    const harness = createHarness();
    const response = await harness.serve(describeObservationCall());
    await response.text();
    await harness.settle();

    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(harness.store.rows()[0]?.origin).toBe("absent");
  });
});

describe("preflight", () => {
  const preflight = (origin: string) =>
    new Request(`${ORIGIN}/mcp`, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, mcp-protocol-version",
      },
    });

  it("answers an allowed Origin with 204, the headers ADR-0001 evidence 6 lists and the label header", async () => {
    const harness = createHarness();
    const response = await harness.serve(preflight("https://inspector.example.test"));
    await harness.settle();

    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toEqual({
      "access-control-allow-origin": "https://inspector.example.test",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers":
        "content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, reporter-label",
      "access-control-expose-headers": "mcp-session-id, retry-after",
      "access-control-max-age": "600",
      vary: "Origin",
    });
    expect(harness.store.rows()).toHaveLength(0);
  });

  it("answers a disallowed Origin with 403 and no CORS headers", async () => {
    const harness = createHarness();
    const response = await harness.serve(preflight("https://evil.example"));
    await harness.settle();

    expect(response.status).toBe(403);
    const corsHeaders = [...response.headers.keys()].filter((name) =>
      name.startsWith("access-control-"),
    );
    expect(corsHeaders).toEqual([]);
    expect(harness.store.rows()).toHaveLength(0);
  });
});

describe("body cap", () => {
  it("serves a body of exactly 64 KiB", async () => {
    const harness = createHarness();
    const body = bodyOfSize(65_536);
    expect(new TextEncoder().encode(body).length).toBe(65_536);

    const response = await harness.serve(
      post("/mcp", body, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" }),
    );
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(serialisedStore(harness.store)).not.toContain("ppppp");
  });

  it("answers 64 KiB + 1 byte with 413 and a JSON-RPC body, keeping no body text", async () => {
    const harness = createHarness();
    const response = await harness.serve(post("/mcp", bodyOfSize(65_537)));
    await harness.settle();

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual(jsonRpcError(-32000));
    expect(harness.handlerCalls).toBe(0);
    const [row] = harness.store.rows();
    expect(row?.classification).toEqual({ kind: "edge", why: "too-large" });
    expect(serialisedStore(harness.store)).not.toContain("ppppp");
  });
});

describe("chunked", () => {
  it("answers a chunked body of 64 KiB + 1 byte with no Content-Length with 413", async () => {
    const harness = createHarness();
    const chunk = new TextEncoder().encode("x".repeat(1024));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 65_537) return controller.close();
        const next = Math.min(chunk.length, 65_537 - sent);
        controller.enqueue(chunk.slice(0, next));
        sent += next;
      },
    });
    const request = new Request(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: BOTH_ACCEPT },
      body: stream,
      // @ts-expect-error -- Node's fetch needs duplex for a streamed body; the Workers types omit it.
      duplex: "half",
    });
    expect(request.headers.get("content-length")).toBeNull();

    const response = await harness.serve(request);
    await harness.settle();

    expect(response.status).toBe(413);
  });
});

describe("parse error", () => {
  it.each([
    ["a truncated body", '{"jsonrpc":', "invalid-json"],
    ["an empty body", "", "empty-body"],
  ])("answers %s with 400 -32700 without calling the SDK", async (_name, body, why) => {
    const harness = createHarness();
    const response = await harness.serve(post("/mcp", body));
    await harness.settle();

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(jsonRpcError(-32700));
    expect(harness.handlerCalls).toBe(0);
    const [row] = harness.store.rows();
    expect(row?.classification).toEqual({ kind: "edge", why });
    expect(row?.reply).toEqual({ status: 400, errorCode: -32700, negotiatedRevision: null });
  });
});

describe("routing anchors", () => {
  it.each(["/x/mcp/r/abcdefgh", "/mcp/r/abcdefgh/extra", "/mcp/", "/mcpx"])(
    "answers %s with 404",
    async (path) => {
      const harness = createHarness();
      const response = await harness.serve(describeObservationCall({ path }));
      expect(response.status).toBe(404);
    },
  );
});

describe("Origin edge cases", () => {
  it("treats an empty Origin as absent, as the SDK does", async () => {
    const harness = createHarness();
    const response = await harness.serve(describeObservationCall({ headers: { origin: "" } }));
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(harness.store.rows()[0]?.origin).toBe("absent");
  });

  it("refuses every browser Origin when the allowlist is not a list of strings", async () => {
    for (const value of ["localhost", ["localhost", 7], null]) {
      const harness = createHarness();
      const probeEnv = { ALLOWED_ORIGIN_HOSTNAMES: value } as unknown as Env;
      const response = await harness.serveWith(
        describeObservationCall({ headers: { origin: "http://localhost:6274" } }),
        probeEnv,
      );
      expect(response.status).toBe(403);
    }
  });
});

describe("classifier inputs", () => {
  it("passes the Mcp-Method header to the classifier", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      describeObservationCall({ headers: { "mcp-method": "tools/list" } }),
    );
    await response.text();
    await harness.settle();

    expect(harness.store.rows()[0]?.classification).toMatchObject({ kind: "reject", code: -32020 });
    expect(harness.store.rows()[0]?.era).toBeNull();
  });
});

describe("edge replies", () => {
  it.each([
    ["an unknown path", post("/unknown", "{}"), 404, -32601, "Method not found"],
    ["a GET", new Request(`${ORIGIN}/mcp`), 405, -32000, "Method not allowed."],
    [
      "a wrong Content-Type",
      post("/mcp", "x", { "content-type": "text/plain" }),
      415,
      -32000,
      "Unsupported Media Type: Content-Type must be application/json",
    ],
    ["a body over the cap", post("/mcp", "x".repeat(65_537)), 413, -32000, "Payload Too Large"],
    ["a body that is not JSON", post("/mcp", "{"), 400, -32700, "Parse error"],
    [
      "a disallowed Origin",
      post("/mcp", "{}", { origin: "https://evil.example" }),
      403,
      -32000,
      "Origin not allowed",
    ],
  ])("answers %s with its JSON-RPC error", async (_name, request, status, code, message) => {
    const harness = createHarness();
    const response = await harness.serve(request);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: null, error: { code, message } });
  });

  it("records a disallowed Origin as an edge row", async () => {
    const harness = createHarness();
    await harness.serve(post("/mcp", "{}", { origin: "https://evil.example" }));
    await harness.settle();
    expect(harness.store.rows()[0]?.classification).toEqual({
      kind: "edge",
      why: "origin-rejected",
    });
  });
});
