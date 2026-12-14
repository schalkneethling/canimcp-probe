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
