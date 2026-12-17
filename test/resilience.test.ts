import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { BOTH_ACCEPT, createHarness, describeObservationCall, ORIGIN } from "./helpers.ts";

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
