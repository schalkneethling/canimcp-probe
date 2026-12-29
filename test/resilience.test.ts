import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createInMemoryStore } from "../src/store.ts";
import {
  BOTH_ACCEPT,
  createHarness,
  describeObservationCall,
  legacyRequest,
  messagesOf,
  ORIGIN,
  post,
} from "./helpers.ts";

const DESCRIBE = { name: "describe_observation", arguments: {} };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("failures inside the probe", () => {
  it("answers 500 -32603 and still records a row when the SDK handler throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({
      createHandler: () => ({
        fetch: () => Promise.reject(new TypeError("client text that must not be logged")),
      }),
    });
    const response = await harness.serve(describeObservationCall());
    await harness.settle();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32603, message: "Internal error" },
    });
    expect(harness.store.rows()[0]?.reply).toEqual({
      status: 500,
      errorCode: -32603,
      negotiatedRevision: null,
    });
    expect(warn.mock.calls).toEqual([[JSON.stringify({ handlerError: "TypeError" })]]);
  });

  it("still answers the client when the store fails, and logs the error class only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({
      store: {
        add: () => Promise.reject(new RangeError("row text that must not be logged")),
        getEncounter: () => Promise.resolve([]),
      },
    });
    const response = await harness.serve(describeObservationCall());
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ storeError: "RangeError" })]]);
  });

  it("logs an unknown store error when the store rejects with no error at all", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({
      store: { add: () => Promise.reject(undefined), getEncounter: () => Promise.resolve([]) },
    });
    const response = await harness.serve(describeObservationCall());
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ storeError: "unknown" })]]);
  });

  it("tells a tools/call client its observation was not stored when the write fails, and tries once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let adds = 0;
    const harness = createHarness({
      store: {
        add: async () => {
          adds += 1;
          throw new RangeError("store down");
        },
      },
    });
    const response = await harness.serve(describeObservationCall());
    const [message] = (await messagesOf(response)) as [
      { result: { content: { text: string }[]; structuredContent: Record<string, unknown> } },
    ];
    await harness.settle();

    expect(response.status).toBe(200);
    expect(message.result.content[0]?.text.split("\n")).toContain(
      "Retention: the probe could not confirm that it stored this observation; if it did, it deletes it after 90 days",
    );
    expect(message.result.structuredContent["storage"]).toMatchObject({ status: "failed" });
    expect(adds).toBe(1);
    warn.mockRestore();
  });

  it("stores a tools/call row before the tool answers, with the reply the client gets", async () => {
    const harness = createHarness();
    let rowsWhenAnswered = -1;
    const response = await harness.serve(describeObservationCall());
    rowsWhenAnswered = harness.store.rows().length;
    const [message] = (await messagesOf(response)) as [{ result: { content: { text: string }[] } }];
    await harness.settle();

    expect(rowsWhenAnswered).toBe(1);
    expect(harness.store.rows()).toHaveLength(1);
    expect(harness.store.rows()[0]?.reply).toEqual({
      status: response.status,
      errorCode: null,
      negotiatedRevision: null,
    });
    expect(message.result.content[0]?.text.split("\n")).toContain(
      "Retention: the probe stored this observation, and deletes it after 90 days",
    );
  });

  it("writes a legacy SSE tools/call row once, from the tool, whatever order the SDK answers in", async () => {
    let adds = 0;
    const inner = createInMemoryStore();
    const harness = createHarness({
      store: {
        add: async (row) => {
          adds += 1;
          return inner.add(row);
        },
      },
    });
    const response = await harness.serve(legacyRequest("tools/call", DESCRIBE));
    const [message] = (await messagesOf(response)) as [{ result: { content: { text: string }[] } }];
    await harness.settle();

    expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect(adds).toBe(1);
    expect(inner.rows()[0]?.reply).toEqual({
      status: 200,
      errorCode: null,
      negotiatedRevision: null,
    });
    expect(message.result.content[0]?.text.split("\n")).toContain(
      "Retention: the probe stored this observation, and deletes it after 90 days",
    );
  });

  it("records a legacy batch with the reply its client got first, after the reply", async () => {
    const harness = createHarness();
    const batch = JSON.stringify([
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: DESCRIBE },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "nope", arguments: {} } },
    ]);
    const response = await harness.serve(
      post("/mcp", batch, { "mcp-protocol-version": "2025-03-26" }),
    );
    const messages = (await messagesOf(response)) as {
      id: number;
      error?: { code: number };
      result?: { content: { text: string }[]; structuredContent: Record<string, unknown> };
    }[];
    await harness.settle();

    const rows = harness.store.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.classification).toEqual({ kind: "legacy", reason: "batch" });
    expect(rows[0]?.reply.errorCode).toBe(messages[0]?.error?.code ?? null);
    expect(rows[0]).not.toHaveProperty("storage");
    const result = messages.find((message) => message.id === 1)?.result;
    expect(result?.structuredContent["storage"]).toMatchObject({ status: "after-reply" });
    const text = result?.content[0]?.text ?? "";
    expect(text.split("\n")).toContain(
      "Retention: the probe stores this observation after it replies, unless the write fails or a daily cap refuses it; if it is stored, it deletes it after 90 days. If the command below answers 404, run it again after a few seconds",
    );
  });

  it("answers a body stream that fails with 400 -32700 and records it as unreadable", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: BOTH_ACCEPT },
        body: new ReadableStream({
          pull(controller) {
            controller.error(new Error("connection reset"));
          },
        }),
        // @ts-expect-error -- Node's fetch needs duplex for a streamed body; the Workers types omit it.
        duplex: "half",
      }),
    );
    await harness.settle();

    expect(response.status).toBe(400);
    expect(harness.store.rows()[0]?.classification).toEqual({
      kind: "edge",
      why: "unreadable-body",
    });
  });
});
