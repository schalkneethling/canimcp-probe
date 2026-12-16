import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { createSdkHandler } from "../src/server.ts";
import { createInMemoryStore } from "../src/store.ts";
import { createProbe, type ProbeDependencies } from "../src/probe.ts";

export const ORIGIN = "https://probe.example.test";
export const MODERN_VERSION = "2026-07-28";
export const BOTH_ACCEPT = "application/json, text/event-stream";
export const ALLOWED_HOSTNAMES = ["localhost", "inspector.example.test"];

/**
 * A probe wired to the real SDK handler and an in-memory store, with every
 * waitUntil promise kept so a test can wait for the row to be written.
 */
export function createHarness(overrides: Partial<ProbeDependencies> = {}) {
  const store = createInMemoryStore();
  const pending: Promise<unknown>[] = [];
  let handlerCalls = 0;
  const probe = createProbe({
    store,
    createHandler: (observation, forgetUrl) => {
      handlerCalls += 1;
      return createSdkHandler(observation, forgetUrl);
    },
    ...overrides,
  });
  const env = { ALLOWED_ORIGIN_HOSTNAMES: ALLOWED_HOSTNAMES } as unknown as Env;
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
