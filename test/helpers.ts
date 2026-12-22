import { DAILY_CAPS, type DailyCaps } from "../src/limits.ts";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { createSdkHandler } from "../src/server.ts";
import { createInMemoryStore, type ObservationStore } from "../src/store.ts";
import { createProbe, type ProbeDependencies } from "../src/probe.ts";

export const ORIGIN = "https://probe.example.test";
export const MODERN_VERSION = "2026-07-28";
export const BOTH_ACCEPT = "application/json, text/event-stream";
export const ALLOWED_HOSTNAMES = ["localhost", "inspector.example.test"];
/** A test-only signing key for minted session ids, 64 hex characters as `openssl rand -hex 32` makes. */
export const SESSION_KEY = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";

/**
 * A probe wired to the real SDK handler and an in-memory store, with every
 * waitUntil promise kept so a test can wait for the row to be written.
 */
export function createHarness({
  store: storeOverride,
  caps = DAILY_CAPS,
  ...overrides
}: Partial<ProbeDependencies> & {
  /** Store methods that replace the in-memory store's own, as a failing store would. */
  store?: Partial<ObservationStore>;
  /** The daily caps the in-memory store enforces. */
  caps?: DailyCaps;
} = {}) {
  const store = createInMemoryStore(caps);
  const pending: Promise<unknown>[] = [];
  let handlerCalls = 0;
  const probe = createProbe({
    // Each method is looked up when the probe calls it, so a test that spies
    // on the store sees only the calls the probe makes.
    storeFor: () => ({
      add: (row) => (storeOverride?.add ?? store.add)(row),
      getEncounter: (id) => (storeOverride?.getEncounter ?? store.getEncounter)(id),
      purgeBefore: (cutoff) => (storeOverride?.purgeBefore ?? store.purgeBefore)(cutoff),
      purgeCountsBefore: (day) =>
        (storeOverride?.purgeCountsBefore ?? store.purgeCountsBefore)(day),
      forgetObservation: (id) => (storeOverride?.forgetObservation ?? store.forgetObservation)(id),
      forgetLabel: (label, now) => (storeOverride?.forgetLabel ?? store.forgetLabel)(label, now),
    }),
    // Every request is allowed unless a test passes its own limiter.
    limiterFor: () => ({ allows: async () => true }),
    createHandler: (observation, context) => {
      handlerCalls += 1;
      return createSdkHandler(observation, context);
    },
    ...overrides,
  });
  const env = {
    ALLOWED_ORIGIN_HOSTNAMES: ALLOWED_HOSTNAMES,
    SESSION_ID_KEY: SESSION_KEY,
    RETENTION_DAYS: 90,
  } as unknown as Env;
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
  return {
    store,
    get handlerCalls() {
      return handlerCalls;
    },
    serve: (request: Request) => probe.fetch(request, env, ctx),
    serveWith: (request: Request, otherEnv: Env) => probe.fetch(request, otherEnv, ctx),
    /** Waits for every promise the probe handed to waitUntil. */
    settle: async () => {
      await Promise.all(pending);
    },
  };
}

export function post(path: string, body: BodyInit | null, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: BOTH_ACCEPT, ...headers },
    body,
  });
}

export function modernEnvelope(
  capabilities: Record<string, unknown> = {},
  clientInfo: Record<string, unknown> = { name: "test-client", version: "1.2.3" },
  version = MODERN_VERSION,
) {
  return {
    [PROTOCOL_VERSION_META_KEY]: version,
    [CLIENT_INFO_META_KEY]: clientInfo,
    [CLIENT_CAPABILITIES_META_KEY]: capabilities,
  };
}

type ModernOptions = {
  version?: string;
  headers?: Record<string, string>;
  capabilities?: Record<string, unknown>;
  path?: string;
};

/** A modern request with the standard headers the SDK requires, all agreeing with the body. */
export function modernRequest(
  method: string,
  params: Record<string, unknown>,
  { version = MODERN_VERSION, headers = {}, capabilities = {}, path = "/mcp" }: ModernOptions = {},
): Request {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method,
    params: { ...params, _meta: modernEnvelope(capabilities, undefined, version) },
  });
  const standard: Record<string, string> = {
    "mcp-protocol-version": version,
    "mcp-method": method,
  };
  const name = params["name"] ?? params["uri"];
  if (typeof name === "string") standard["mcp-name"] = name;
  return post(path, body, { ...standard, ...headers });
}

export function describeObservationCall(options: ModernOptions = {}) {
  return modernRequest("tools/call", { name: "describe_observation", arguments: {} }, options);
}

/** Every JSON-RPC message in a response body, whether it came as JSON or as SSE. */
export async function messagesOf(response: Response): Promise<unknown[]> {
  const text = await response.text();
  if ((response.headers.get("content-type") ?? "").startsWith("text/event-stream")) {
    return text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice("data: ".length)));
  }
  return [JSON.parse(text)];
}

export function serialisedStore(store: ReturnType<typeof createInMemoryStore>): string {
  return JSON.stringify(store.rows());
}

export const LEGACY_VERSION = "2025-06-18";

type LegacyOptions = {
  sessionId?: string;
  accept?: string;
  headers?: Record<string, string>;
};

/**
 * A legacy JSON-RPC message, as a client of the 2025 revisions sends it: no
 * `_meta` envelope, and after initialize an MCP-Protocol-Version header. A
 * notification (no `id`) is sent when `id` is null.
 */
export function legacyRequest(
  method: string,
  params: Record<string, unknown> | undefined,
  { sessionId, accept = BOTH_ACCEPT, headers = {} }: LegacyOptions = {},
  id: number | null = 1,
): Request {
  const message = {
    jsonrpc: "2.0",
    ...(id === null ? {} : { id }),
    method,
    ...(params === undefined ? {} : { params }),
  };
  return post("/mcp", JSON.stringify(message), {
    accept,
    ...(method === "initialize" ? {} : { "mcp-protocol-version": LEGACY_VERSION }),
    ...(sessionId === undefined ? {} : { "mcp-session-id": sessionId }),
    ...headers,
  });
}

export function legacyInitialize(
  capabilities: Record<string, unknown> = { roots: { listChanged: true } },
  { version = LEGACY_VERSION, ...options }: LegacyOptions & { version?: string } = {},
) {
  return legacyRequest(
    "initialize",
    {
      protocolVersion: version,
      capabilities,
      clientInfo: { name: "legacy-client", version: "0.9.0" },
    },
    options,
  );
}

/** A non-POST request to /mcp, with the session id when one is given. */
export function bareRequest(method: string, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/mcp`, { method, headers });
}
