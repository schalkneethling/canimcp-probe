import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { describe, expect, it } from "vite-plus/test";
import { capCapabilities, capString, declarationsOf } from "../src/normalise.ts";
import {
  BOTH_ACCEPT,
  createHarness,
  modernEnvelope,
  modernRequest,
  ORIGIN,
  post,
  serialisedStore,
} from "./helpers.ts";

// Regression tests for the adversarial review of the first slice. Each names
// the hostile input that once escaped a cap, threw or disagreed with the SDK.

describe("caps hold for every stored field", () => {
  it("keeps no uncapped version text in the classification", async () => {
    const harness = createHarness();
    const version = `1999-01-01alice@example.com${"Q".repeat(3000)}`;
    const response = await harness.serve(
      post(
        "/mcp",
        JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
          params: { _meta: modernEnvelope({}, undefined, version) },
        }),
      ),
    );
    await response.text();
    await harness.settle();

    expect(harness.store.rows()).toHaveLength(1);
    expect(harness.store.rows()[0]?.protocolRevision).toEqual({ _truncated: true });
    expect(serialisedStore(harness.store)).not.toContain("alice");
  });

  it("keeps no MCP-Protocol-Version header value when the body names none", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      post("/mcp", JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), {
        "mcp-protocol-version": `2026-07-28${"Z".repeat(3000)}`,
      }),
    );
    await response.text();
    await harness.settle();

    expect(serialisedStore(harness.store)).not.toContain("ZZZZ");
  });

  it("keeps only the type of capabilities that are not an object", () => {
    expect(capCapabilities("free text from the client")).toEqual({ _type: "string" });
    expect(capCapabilities(["a"])).toEqual({ _type: "array" });
    expect(capString(["a"])).toEqual({ _type: "array" });
  });
});

describe("hostile structure", () => {
  it("answers and stores capabilities nested 4,000 deep", async () => {
    const harness = createHarness();
    const nested = `${"[".repeat(4000)}${"]".repeat(4000)}`;
    const body = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","clientInfo":{"name":"c","version":"1"},"capabilities":{"x":${nested}}}}`;
    const response = await harness.serve(post("/mcp", body));
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(harness.store.rows()[0]?.shapeId).toMatch(/^[0-9a-f]{16}$/);
  });

  it("compares a header padded with 60,000 spaces in linear time", async () => {
    const harness = createHarness();
    const started = performance.now();
    const response = await harness.serve(
      modernRequest("tools/list", {}, { headers: { "mcp-method": `a${" ".repeat(60_000)}a` } }),
    );
    await response.text();
    await harness.settle();

    // The quadratic regex this replaced took about 3 seconds on this input.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(harness.store.rows()[0]?.headers.method).toEqual({ present: true, matchesBody: false });
  });

  it("finds no Mcp-Name source for an inherited key such as toString", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      post(
        "/mcp",
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "toString",
          params: { "function toString() { [native code] }": "x", _meta: modernEnvelope() },
        }),
        { "mcp-protocol-version": "2026-07-28", "mcp-method": "toString", "mcp-name": "x" },
      ),
    );
    await response.text();
    await harness.settle();

    expect(harness.store.rows()[0]?.headers.name).toEqual({ present: true, matchesBody: null });
  });
});

describe("declarations follow the SDK's route", () => {
  it("reads a modern initialize from its envelope, not its params", () => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "from-params", version: "0" },
        capabilities: { roots: {} },
        _meta: {
          [PROTOCOL_VERSION_META_KEY]: "2026-07-28",
          [CLIENT_INFO_META_KEY]: { name: "from-envelope", version: "1" },
          [CLIENT_CAPABILITIES_META_KEY]: { sampling: {} },
        },
      },
    };
    const modern = { kind: "modern", messageKind: "request", era: "modern" } as const;

    expect(declarationsOf(body, modern)).toEqual({
      method: "initialize",
      protocolRevision: "2026-07-28",
      clientInfo: { name: "from-envelope", version: "1", title: null },
      capabilities: { sampling: {} },
    });
    expect(declarationsOf(body, { kind: "legacy", reason: "initialize" }).protocolRevision).toBe(
      "2025-06-18",
    );
  });
});

describe("edge rows", () => {
  it("have no shape id, because they carry no declarations", async () => {
    const harness = createHarness();
    await harness.serve(post("/mcp", ""));
    await harness.settle();

    expect(harness.store.rows()[0]?.shapeId).toBeNull();
  });

  it("refuse a declared Content-Length over the cap without reading the body", async () => {
    const harness = createHarness();
    let pulled = false;
    const request = new Request(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: BOTH_ACCEPT,
        "content-length": "65537",
      },
      // highWaterMark 0, so the stream is pulled only when someone reads it.
      body: new ReadableStream(
        {
          pull(controller) {
            pulled = true;
            controller.close();
          },
        },
        { highWaterMark: 0 },
      ),
      // @ts-expect-error -- Node's fetch needs duplex for a streamed body; the Workers types omit it.
      duplex: "half",
    });
    expect(request.headers.get("content-length")).toBe("65537");

    const response = await harness.serve(request);
    await harness.settle();

    expect(response.status).toBe(413);
    expect(pulled).toBe(false);
  });
});
