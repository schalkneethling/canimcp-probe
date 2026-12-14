import { capString, isObject } from "./normalise.ts";
import type { ProbeReply } from "./observation.ts";

/** The most of a reply the probe reads to find its first message. SDK replies are far smaller. */
const REPLY_READ_LIMIT_BYTES = 64 * 1024;

/**
 * Splits a response so the client gets its stream untouched and the probe gets
 * a promise of the reply facts. The probe's copy is read only up to the first
 * JSON-RPC message, and then cancelled: a reply that stays open as a stream
 * (`subscriptions/listen`) still yields a row once its first message arrives,
 * and the row never waits for the stream to end.
 */
export function splitReply(response: Response): [Response, Promise<ProbeReply>] {
  const contentType = response.headers.get("content-type") ?? "";
  const sse = contentType.startsWith("text/event-stream");
  const json = contentType.startsWith("application/json");
  if (response.body === null || (!sse && !json)) {
    return [response, Promise.resolve(replyOf(response.status, undefined))];
  }
  const [forClient, forProbe] = response.body.tee();
  const clientResponse = new Response(forClient, response);
  const facts = firstMessage(forProbe, sse).then((message) => replyOf(response.status, message));
  return [clientResponse, facts];
}

/** The facts of a reply the probe wrote itself, so it knows the error code without reading. */
export function replyOf(status: number, message: unknown): ProbeReply {
  const body = isObject(message) ? message : undefined;
  const error = isObject(body?.["error"]) ? body["error"] : undefined;
  const result = isObject(body?.["result"]) ? body["result"] : undefined;
  const code = error?.["code"];
  // Only an InitializeResult carries protocolVersion; every other result has none.
  const negotiated =
    result !== undefined && "serverInfo" in result ? result["protocolVersion"] : undefined;
  return {
    status,
    errorCode: typeof code === "number" ? code : null,
    negotiatedRevision: capString(negotiated),
  };
}

/**
 * Reads until the first complete JSON-RPC message, then cancels the probe's
 * copy. SSE messages are one `data: <json>` line each, as the SDK writes them
 * (WebStandardStreamableHTTPServerTransport.writeSSEEvent, ADR-0001 sse.ts).
 */
async function firstMessage(stream: ReadableStream<Uint8Array>, sse: boolean): Promise<unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value !== undefined) {
        read += value.byteLength;
        text += decoder.decode(value, { stream: true });
      }
      if (sse) {
        const message = firstSseMessage(text);
        if (message !== undefined) return message;
      }
      if (done || read > REPLY_READ_LIMIT_BYTES) break;
    }
    return sse ? undefined : parseOrUndefined(text + decoder.decode());
  } catch {
    return undefined;
  } finally {
    // Not awaited: a tee branch's cancel settles only once the other branch is
    // cancelled too, so awaiting it would hold the row until the client's
    // stream ends, which for subscriptions/listen may be never.
    reader.cancel().catch(() => {});
  }
}

function firstSseMessage(text: string): unknown {
  for (const line of text.split("\n").slice(0, -1)) {
    if (!line.startsWith("data: ")) continue;
    const message = parseOrUndefined(line.slice("data: ".length));
    if (message !== undefined) return message;
  }
  return undefined;
}

function parseOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
