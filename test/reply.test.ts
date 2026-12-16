import { describe, expect, it } from "vite-plus/test";
import { splitReply } from "../src/reply.ts";

const encoder = new TextEncoder();

describe("reply", () => {
  it("gives the facts once the first SSE message arrives, while the stream stays open", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(streamController) {
        controller = streamController;
      },
    });
    const response = new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });

    const [forClient, facts] = splitReply(response);
    controller.enqueue(encoder.encode('event: message\ndata: {"jsonrpc":"2.0","id":7,"error":'));
    controller.enqueue(encoder.encode('{"code":-32601,"message":"x"}}\n\n'));

    // The stream is never closed, yet the facts arrive.
    expect(await facts).toEqual({ status: 200, errorCode: -32601, negotiatedRevision: null });

    // The client still receives everything, including what comes later.
    const reader = forClient.body!.getReader();
    controller.enqueue(encoder.encode("event: message\ndata: {}\n\n"));
    controller.close();
    let text = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      text += new TextDecoder().decode(chunk.value);
    }
    expect(text).toContain('"code":-32601');
    expect(text).toContain("data: {}");
  });

  it("reads a JSON reply's error code", async () => {
    const [, facts] = splitReply(
      Response.json(
        { jsonrpc: "2.0", id: 1, error: { code: -32022, message: "x" } },
        { status: 400 },
      ),
    );
    expect(await facts).toEqual({ status: 400, errorCode: -32022, negotiatedRevision: null });
  });

  it("records only the status of a reply that is neither JSON nor SSE", async () => {
    const [, facts] = splitReply(new Response("plain", { status: 500 }));
    expect(await facts).toEqual({ status: 500, errorCode: null, negotiatedRevision: null });
  });
});

describe("reply limits and content types", () => {
  it("reads a JSON reply whose content type has parameters", async () => {
    const [, facts] = splitReply(
      new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "x" } }),
        {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      ),
    );
    expect(await facts).toEqual({ status: 200, errorCode: -32602, negotiatedRevision: null });
  });

  it("stops reading a JSON reply once 64 KiB have arrived instead of buffering it whole", async () => {
    // Sent in 8 KiB chunks, with the error code after 100 KiB of padding.
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      padding: "p".repeat(100 * 1024),
      error: { code: 1 },
    });
    const bytes = encoder.encode(text);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(offset, offset + 8192));
        offset += 8192;
      },
    });
    const [forClient, facts] = splitReply(
      new Response(body, { headers: { "content-type": "application/json" } }),
    );

    expect((await facts).errorCode).toBeNull();
    // The client still gets the whole reply.
    expect(await forClient.text()).toBe(text);
  });

  it("reads the negotiated revision only from an InitializeResult", async () => {
    const reply = (result: Record<string, unknown>) =>
      splitReply(Response.json({ jsonrpc: "2.0", id: 1, result }))[1];
    expect(
      (await reply({ protocolVersion: "2025-06-18", serverInfo: {} })).negotiatedRevision,
    ).toBe("2025-06-18");
    expect((await reply({ protocolVersion: "2025-06-18" })).negotiatedRevision).toBeNull();
  });
});

describe("reply streams", () => {
  const sse = (body: BodyInit, contentType = "text/event-stream") =>
    splitReply(new Response(body, { headers: { "content-type": contentType } }))[1];

  it("skips a data line that is not JSON and reads the next message", async () => {
    const text =
      'data: \n\nevent: message\ndata: {"jsonrpc":"2.0","id":1,"error":{"code":-32601}}\n\n';
    expect((await sse(text)).errorCode).toBe(-32601);
  });

  it("reads SSE whose content type has parameters", async () => {
    const text = 'data: {"jsonrpc":"2.0","id":1,"error":{"code":-32602}}\n\n';
    expect((await sse(text, "text/event-stream; charset=utf-8")).errorCode).toBe(-32602);
  });

  it("records only the status when the stream fails before a message", async () => {
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("reset"));
      },
    });
    expect(await sse(failing)).toEqual({ status: 200, errorCode: null, negotiatedRevision: null });
  });

  it("records only the status of a body with no content type", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"error":{"code":1}}'));
        controller.close();
      },
    });
    const response = new Response(body, { status: 202 });
    expect(response.headers.get("content-type")).toBeNull();
    expect(await splitReply(response)[1]).toEqual({
      status: 202,
      errorCode: null,
      negotiatedRevision: null,
    });
  });
});
