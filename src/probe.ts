import {
  classifyInboundRequest,
  isJsonContentType,
  readRequestBody,
  validateOriginHeader,
} from "@modelcontextprotocol/server";
import { classificationOf, eraOf } from "./classification.ts";
import { jsonRpcError, preflightResponse, reporterLabelOf, routeOf, withCors } from "./edge.ts";
import { encounterViewOf, type EncounterView } from "./encounter.ts";
import { answerForget, FORGET_PATH, forgetError } from "./forget.ts";
import { headerFactsOf } from "./header-facts.ts";
import { addressKeyOf, GLOBAL_CAP_ALERT, rateLimiterOf, type RateLimiter } from "./limits.ts";
import { acceptPreference, declarationsOf, shapeIdOf } from "./normalise.ts";
import type { Classification, Observation, ObservedRequest, ProbeReply } from "./observation.ts";
import { replyOf, splitReply } from "./reply.ts";
import { retentionDaysOf } from "./retention.ts";
import { createSdkHandler, type ProbeHandler, type ToolContext } from "./server.ts";
import type { RowStorage } from "./tool-text.ts";
import { mintSessionId, readSessionId, sessionKeyOf } from "./session-id.ts";
import type { ObservationStore } from "./store.ts";

/**
 * What a client gets when the tool answers a single request: a JSON-RPC
 * result, so status 200 and no error code. If the SDK failed after the tool
 * ran, the client would get a 500 that the row does not show; the SDK has no
 * step after the tool that fails for a result this tool returns.
 */
const TOOL_RESULT_REPLY: ProbeReply = { status: 200, errorCode: null, negotiatedRevision: null };

/** The probe's own body cap. The SDK's maxRequestBodySize does not apply to a parsedBody (ADR-0001, evidence 3). */
const MAX_BODY_BYTES = 64 * 1024;

export type ProbeDependencies = {
  /** The store for a request, from its bindings: the Worker passes D1, tests pass memory. */
  storeFor: (env: Env) => ObservationStore;
  createHandler?: (observed: ObservedRequest, context: ToolContext) => ProbeHandler;
  /**
   * The rate limiter for a request: the Worker wraps its binding, tests pass
   * a stub. `null` means the binding is missing.
   */
  limiterFor?: (env: Env) => RateLimiter | null;
  /** Raises the global cap's one alert line; it is only ever given fixed text. */
  alert?: (text: string) => void;
  now?: () => Date;
  newId?: () => string;
};

type EdgeReason = Extract<Classification, { kind: "edge" }>["why"];

/** What became of a row the probe tried to store. */
type Recorded = Exclude<RowStorage, "after-reply">;
type Body = { ok: true; value: unknown } | { ok: false; why: EdgeReason };

/**
 * The probe edge (ADR-0001, "Decision"): check the path and the Origin, read
 * the body once under a 64 KiB cap, classify it with the SDK, keep the facts
 * the pilot spec lists, and hand the parsed body to the SDK. Each POST to an
 * MCP path becomes one row, written once with the reply it got: after the
 * reply, or for a tools/call before the tool answers, when the reply is
 * already settled.
 */
export function createProbe({
  storeFor,
  createHandler = createSdkHandler,
  limiterFor = (env) => rateLimiterOf(env.PROBE_RATE_LIMITER),
  alert = (text) => console.warn(JSON.stringify({ alert: text })),
  now = () => new Date(),
  newId = () => crypto.randomUUID(),
}: ProbeDependencies): {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => Promise<Response>;
} {
  return {
    async fetch(request, env, ctx) {
      const receivedAt = now().toISOString();
      const url = new URL(request.url);
      const route = routeOf(url.pathname);
      const forgetting = url.pathname === FORGET_PATH;
      if (route === null && !forgetting) return jsonRpcError(404, -32601, "Method not found");
      const reporterLabel = route === null ? null : reporterLabelOf(request.headers, route.label);
      const store = storeFor(env);

      const httpMethod = request.method.toUpperCase();
      const originHeader = request.headers.get("origin");
      const originPresent = originHeader !== null && originHeader !== "";
      const originAllowed = validateOriginHeader(originHeader, allowedHostnames(env)).ok;
      const corsOrigin = originPresent && originAllowed ? originHeader : null;
      const refusal = await refusalOf(limiterFor(env), request.headers, reporterLabel, forgetting);
      if (refusal !== null) {
        // No row: a limited client gets nothing stored, whatever it sent.
        const { status, code, message, headers } = refusal;
        return forgetting
          ? forgetError(status, message, headers)
          : withCors(jsonRpcError(status, code, message, headers), corsOrigin);
      }
      if (route === null) {
        // /forget: no row, no CORS headers, and the same Origin rule as the MCP
        // paths, so a page cannot spend its visitors' addresses on guessing labels.
        if (!originAllowed) return forgetError(403, "Origin not allowed");
        return answerForget(request, store);
      }
      // Imported only when a request is observed, so OPTIONS and a rejected
      // Origin cost no key import or signature check.
      let sessionKey: Promise<CryptoKey | null> | undefined;
      const signingKey = () => (sessionKey ??= sessionKeyOf(env.SESSION_ID_KEY));

      const observe = async (
        body: unknown,
        classification: Classification,
      ): Promise<ObservedRequest> => {
        const declarations = declarationsOf(body);
        const era = eraOf(classification);
        // A request with no body (one the probe answered at the edge, a GET or
        // a DELETE) declares nothing, so it has no shape; a hash of all-null
        // fields would count as one in aggregates.
        const declaresNothing = body === undefined;
        const session = await readSessionId(
          request.headers.get("mcp-session-id"),
          await signingKey(),
        );
        return {
          observationId: newId(),
          receivedAt,
          reporterLabel,
          httpMethod,
          accept: acceptPreference(request.headers.get("accept")),
          origin: !originPresent ? "absent" : originAllowed ? "accepted" : "rejected",
          headers: headerFactsOf(request.headers, body, session.fact),
          encounterId: session.encounterId,
          ...declarations,
          era,
          shapeId: declaresNothing ? null : await shapeIdOf({ ...declarations, era }),
          classification,
        };
      };
      /**
       * Writes the row with its reply, unless a daily cap refuses it. The
       * returned promise tells a caller that waits for it what became of the
       * row; a failed write is logged and never thrown, so the client is
       * still answered.
       */
      const record = (
        observed: ObservedRequest,
        reply: ProbeReply | Promise<ProbeReply>,
      ): Promise<Recorded> => {
        const write = Promise.resolve(reply)
          .then((facts) => store.add({ ...observed, reply: facts }))
          .then(
            (added): Recorded => {
              if (added.outcome === "stored") return "stored";
              if (added.outcome === "global-cap" && added.alert) alert(GLOBAL_CAP_ALERT);
              return "capped";
            },
            (error: unknown): Recorded => {
              console.warn(JSON.stringify({ storeError: (error as Error)?.name ?? "unknown" }));
              return "failed";
            },
          );
        ctx.waitUntil(write);
        return write;
      };
      /** Answers a POST at the edge, before the SDK, and records it without its body. */
      const answerAtEdge = async (why: EdgeReason, response: Response) => {
        const body = await response.clone().json();
        void record(
          await observe(undefined, { kind: "edge", why }),
          Promise.resolve(replyOf(response.status, body)),
        );
        return response;
      };

      if (!originAllowed) {
        // A preflight from a disallowed Origin gets no CORS headers, so the
        // browser stops there. Only a POST becomes a row.
        const refused = jsonRpcError(403, -32000, "Origin not allowed");
        return httpMethod === "POST" ? answerAtEdge("origin-rejected", refused) : refused;
      }
      if (httpMethod === "OPTIONS") return preflightResponse(corsOrigin);
      if (httpMethod !== "POST") {
        const response = jsonRpcError(405, -32000, "Method not allowed.", { allow: "POST" });
        // A GET (a client opening an SSE stream) and a DELETE (a client ending
        // its session) are facts about a legacy session, so each is a row of
        // its own, joined to the encounter when it echoes a minted id. The
        // stateless probe serves neither, as the SDK would not either.
        if (httpMethod === "GET" || httpMethod === "DELETE") {
          const classification = classificationOf(classifyInboundRequest({ httpMethod }));
          void record(
            await observe(undefined, classification),
            replyOf(405, await response.clone().json()),
          );
        }
        return withCors(response, corsOrigin);
      }
      if (!isJsonContentType(request.headers.get("content-type"))) {
        const response = jsonRpcError(
          415,
          -32000,
          "Unsupported Media Type: Content-Type must be application/json",
        );
        return withCors(await answerAtEdge("unsupported-media-type", response), corsOrigin);
      }

      const body = await readBody(request);
      if (!body.ok) {
        const response =
          body.why === "too-large"
            ? jsonRpcError(413, -32000, "Payload Too Large")
            : jsonRpcError(400, -32700, "Parse error");
        return withCors(await answerAtEdge(body.why, response), corsOrigin);
      }

      const outcome = classifyInboundRequest({
        httpMethod,
        ...optionalHeader("protocolVersionHeader", request.headers.get("mcp-protocol-version")),
        ...optionalHeader("mcpMethodHeader", request.headers.get("mcp-method")),
        ...optionalHeader("mcpNameHeader", request.headers.get("mcp-name")),
        body: body.value,
      });
      let observed: ObservedRequest;
      let response: Response;
      try {
        observed = await observe(body.value, classificationOf(outcome));
      } catch (error) {
        // The request is still answered, but without a row, because the facts
        // could not be computed.
        console.warn(JSON.stringify({ observeError: (error as Error)?.name ?? "unknown" }));
        return withCors(jsonRpcError(500, -32603, "Internal error"), corsOrigin);
      }
      const encounterFor = (current: ObservedRequest) => encounterView(store, current);
      const legacyInitialize =
        observed.classification.kind === "legacy" &&
        observed.classification.reason === "initialize";
      // Minted before the SDK runs, and sent only if its reply is an InitializeResult.
      const key = legacyInitialize ? await signingKey() : null;
      const minted = key === null ? null : await mintSessionId(key);
      // The tool stores its own request's row before it answers, so its text
      // can say whether the row was stored. Once the tool runs, the reply to a
      // single request is settled: a result, status 200, no error code. In a
      // legacy batch the reply starts with whichever call is answered first,
      // so a batch's row waits for the reply like any other.
      let storedByTool: Promise<Recorded> | null = null;
      const singleRequest = !Array.isArray(body.value);
      const storeRow = async (): Promise<RowStorage> => {
        if (!singleRequest) return "after-reply";
        storedByTool ??= record(observed, TOOL_RESULT_REPLY);
        return storedByTool;
      };
      try {
        const encounter = await encounterFor(observed);
        const handler = createHandler(observed, {
          forgetUrl: `${url.origin}${FORGET_PATH}`,
          retentionDays: retentionDaysOf(env.RETENTION_DAYS),
          encounter,
          storeRow,
        });
        response = await handler.fetch(request, { parsedBody: body.value });
      } catch (error) {
        console.warn(JSON.stringify({ handlerError: (error as Error)?.name ?? "unknown" }));
        response = jsonRpcError(500, -32603, "Internal error");
      }
      const [clientResponse, reply] = splitReply(response);
      if (minted !== null) {
        // The header has to go out with the reply, so the probe reads the
        // reply's one SSE message before answering (ADR-0001, evidence 4). It
        // reads its own copy of the stream, as splitReply tees it, so the
        // client's copy keeps every byte. Only an InitializeResult carries a
        // negotiated version.
        const facts = await reply;
        if (typeof facts.negotiatedRevision === "string") {
          // Written before the client learns the id, so the session's next
          // request always finds its initialize row (ObservationStore). If the
          // write fails, the client gets its reply without an id, because a
          // minted id with no stored declaration could never be joined, and
          // the same holds for a row a daily cap refused. The row is not
          // written a second time.
          const recorded = await record({ ...observed, encounterId: minted.encounterId }, facts);
          if (recorded !== "stored") return withCors(clientResponse, corsOrigin);
          const headers = new Headers(clientResponse.headers);
          headers.set("mcp-session-id", minted.header);
          return withCors(
            new Response(clientResponse.body, {
              status: clientResponse.status,
              statusText: clientResponse.statusText,
              headers,
            }),
            corsOrigin,
          );
        }
      }
      // Decided once the reply is known, not when handler.fetch resolves: on the
      // legacy SSE path the SDK returns its Response before the tool runs, and
      // the tool has always run by the time its result is the reply. So the
      // row is written once, by the tool or here, never both.
      ctx.waitUntil(reply.then((facts) => storedByTool ?? record(observed, facts)));
      return withCors(clientResponse, corsOrigin);
    },
  };
}

/**
 * The session a legacy `tools/call` belongs to, for the tool's text. Only a
 * legacy request needs it, because a modern request declares everything in
 * its own envelope, and only `tools/call` shows text. A store that cannot be
 * read leaves the request unjoined rather than failing it.
 */
async function encounterView(
  store: ObservationStore,
  observed: ObservedRequest,
): Promise<EncounterView | null> {
  if (observed.classification.kind !== "legacy" || observed.method !== "tools/call") return null;
  let rows: readonly Observation[] | null = [];
  if (observed.encounterId !== null) {
    try {
      rows = await store.getEncounter(observed.encounterId);
    } catch (error) {
      console.warn(JSON.stringify({ storeError: (error as Error)?.name ?? "unknown" }));
      rows = null;
    }
  }
  return encounterViewOf(observed, rows);
}

/** Why a request goes no further than the rate limiter, for either kind of route to answer. */
type Refusal = { status: number; code: number; message: string; headers?: Record<string, string> };

/**
 * The refusal for a request the rate limiter stops, or `null` when it may go
 * on. The limiter is keyed on the connecting IP address and, separately, on
 * the reporter label, so neither new labels from one address nor one label
 * from many addresses get past it. The address is read here, handed to the
 * limiter and dropped: it is never stored, logged or put in a response (pilot
 * spec, section 4).
 *
 * /forget has its own counter for each address, so a client that is over the
 * limit on the MCP paths does not block its developer's deletion.
 *
 * A missing binding is a configuration error, so the probe refuses every
 * request rather than run with no rate limit. When the limiter fails on one
 * request, an MCP request is served, because the daily caps still bound what
 * it can store, and a deletion is refused, because nothing else bounds how
 * many labels a client can try. Only the error's name is logged, as its
 * message could hold the key.
 */
async function refusalOf(
  limiter: RateLimiter | null,
  headers: Headers,
  label: string | null,
  forgetting: boolean,
): Promise<Refusal | null> {
  if (limiter === null) {
    console.warn(JSON.stringify({ configError: "PROBE_RATE_LIMITER" }));
    return { status: 500, code: -32603, message: "Internal error" };
  }
  // Cloudflare sets CF-Connecting-IP on every request it passes to a Worker.
  const addressKey = addressKeyOf(headers.get("cf-connecting-ip"));
  const keys = [forgetting ? `forget:${addressKey}` : addressKey];
  if (label !== null) keys.push(`label:${label}`);
  const retryAfter = { "retry-after": "60" };
  try {
    const allowed = await Promise.all(keys.map((key) => limiter.allows(key)));
    if (allowed.every(Boolean)) return null;
    return { status: 429, code: -32000, message: "Too many requests", headers: retryAfter };
  } catch (error) {
    console.warn(JSON.stringify({ rateLimitError: (error as Error)?.name ?? "unknown" }));
    if (!forgetting) return null;
    return { status: 503, code: -32000, message: "Try again later", headers: retryAfter };
  }
}

/**
 * Reads the body once, under the cap. `readRequestBody` refuses a declared
 * Content-Length over the cap unread and stops a chunked body as soon as it
 * passes the cap.
 */
async function readBody(request: Request): Promise<Body> {
  let text: string;
  try {
    const read = await readRequestBody(request, MAX_BODY_BYTES);
    if (read.tooLarge) return { ok: false, why: "too-large" };
    text = read.text;
  } catch {
    return { ok: false, why: "unreadable-body" };
  }
  if (text.length === 0) return { ok: false, why: "empty-body" };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, why: "invalid-json" };
  }
}

/**
 * The Origin hostnames the probe accepts, in the form validateOriginHeader
 * takes: lowercase hostnames with no scheme or port (ADR-0001, evidence 6). A
 * value that is not a list of strings allows no browser Origin at all.
 */
function allowedHostnames(env: Env): string[] {
  const value: unknown = env.ALLOWED_ORIGIN_HOSTNAMES;
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : [];
}

/** Spreads `{ [key]: value }` only when the header is present, for exactOptionalPropertyTypes. */
function optionalHeader<K extends string>(key: K, value: string | null): { [P in K]?: string } {
  return (value === null ? {} : { [key]: value }) as { [P in K]?: string };
}
