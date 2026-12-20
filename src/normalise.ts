import {
  classifyInboundRequest,
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { canonicalJson } from "./canonical-json.ts";
import type {
  AcceptPreference,
  ObservedRequest,
  StoredClientInfo,
  StoredString,
  TruncatedCapabilities,
} from "./observation.ts";

/** Pilot spec, section 6: every stored string is capped at 200 characters. */
const STRING_MAX_CHARACTERS = 200;
/** Pilot spec, section 6: capabilities are capped at 8 KiB of serialised JSON. */
export const CAPABILITIES_MAX_BYTES = 8 * 1024;

/**
 * The client capability keys the MCP specification defines with a fixed shape,
 * from `ClientCapabilitiesSchema` in @modelcontextprotocol/server 2.3.1. The
 * schema also defines `experimental` and `extensions`, but as free-form
 * records, so their values are treated like those of a key it does not define:
 * only their types are stored (issue #32). The schema is not exported, so no
 * test compares this list with it: check it again when the SDK is updated.
 */
const DEFINED_CAPABILITY_KEYS: ReadonlySet<string> = new Set([
  "sampling",
  "elicitation",
  "roots",
  "tasks",
]);

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;
/** Characters counted as code points, so an emoji is one, not the two UTF-16 units `length` counts. */
function characterLength(text: string): number {
  let count = 0;
  for (const _codePoint of text) count += 1;
  return count;
}

export function capString(value: unknown): StoredString {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return { _type: Array.isArray(value) ? "array" : typeof value };
  return characterLength(value) > STRING_MAX_CHARACTERS ? { _truncated: true } : value;
}

/** Stored capabilities, and which of the three forms they take. */
export type StoredCapabilities = Pick<ObservedRequest, "capabilities" | "capabilitiesStoredAs">;

/**
 * Capabilities as the probe stores them (pilot spec, section 6). Under the keys
 * the specification defines, every string is capped at 200 characters, like
 * any other stored string. Under every other key, each value is replaced by its
 * JSON type name, so no free text from those keys is stored. The result is kept
 * whole when its JSON fits in 8 KiB. Over the cap, only the
 * top-level keys are kept, in the order received: a key over 200 characters is
 * left out, and keys are added until one more would take the stored value over
 * 8 KiB. `keys_complete` is false if any key was left out.
 */
export function storeCapabilities(received: unknown): StoredCapabilities {
  if (received === undefined || received === null) {
    return { capabilities: null, capabilitiesStoredAs: null };
  }
  // Capabilities are an object by the MCP schema. Anything else could be free
  // text, so only its type is kept, as for a string field that is not a string.
  if (!isObject(received)) {
    return {
      capabilities: { _type: Array.isArray(received) ? "array" : typeof received },
      capabilitiesStoredAs: "type-only",
    };
  }
  const value = storedFormOf(received);
  if (byteLength(JSON.stringify(value)) <= CAPABILITIES_MAX_BYTES) {
    return { capabilities: value, capabilitiesStoredAs: "whole" };
  }

  const topLevelKeys = Object.keys(value);
  const keys: string[] = [];
  // Measured with `false`, the longer of the two flags, so the final value fits
  // whichever flag it ends with.
  const sizeWith = (candidate: string[]) =>
    byteLength(JSON.stringify({ _truncated: true, keys: candidate, keys_complete: false }));
  for (const key of topLevelKeys) {
    if (characterLength(key) > STRING_MAX_CHARACTERS) continue;
    if (sizeWith([...keys, key]) > CAPABILITIES_MAX_BYTES) break;
    keys.push(key);
  }
  const truncated: TruncatedCapabilities = {
    _truncated: true,
    keys,
    keys_complete: keys.length === topLevelKeys.length,
  };
  return { capabilities: truncated, capabilitiesStoredAs: "key-list" };
}

/** The stored value alone, for callers that do not need its form. */
export function capCapabilities(received: unknown): unknown {
  return storeCapabilities(received).capabilities;
}

/** Under a defined key: a string capped at 200 characters, any other leaf as sent. */
const capLeaf = (leaf: unknown): unknown => (typeof leaf === "string" ? capString(leaf) : leaf);

/** Under any other key: the leaf's JSON type name, never its value. */
const typeOfLeaf = (leaf: unknown): string => (leaf === null ? "null" : typeof leaf);

/**
 * `received` with each top-level key's value reduced by the rule for that key.
 * A key over 200 characters is left out here too, at every depth.
 */
function storedFormOf(received: Record<string, unknown>): Record<string, unknown> {
  const stored: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(received)) {
    if (characterLength(key) > STRING_MAX_CHARACTERS) continue;
    defineKey(
      stored,
      key,
      mapLeaves(child, DEFINED_CAPABILITY_KEYS.has(key) ? capLeaf : typeOfLeaf),
    );
  }
  return stored;
}

/**
 * A copy of `root` with every leaf replaced by `leaf(value)`, at any depth and
 * inside arrays. Keys, their order and array lengths are kept, except a key
 * over 200 characters, which is left out: a key is free text too, and the
 * report schema rejects a key path segment that long. It walks with
 * its own stack, not recursion, so capabilities nested thousands deep cannot
 * overflow the call stack.
 */
function mapLeaves(root: unknown, leaf: (value: unknown) => unknown): unknown {
  if (!Array.isArray(root) && !isObject(root)) return leaf(root);
  const copy: object = Array.isArray(root) ? [] : {};
  const stack: Array<[source: object, target: object]> = [[root, copy]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [source, target] = next;
    for (const [key, child] of Object.entries(source)) {
      if (characterLength(key) > STRING_MAX_CHARACTERS) continue;
      let stored: unknown;
      if (Array.isArray(child)) stack.push([child, (stored = [])]);
      else if (isObject(child)) stack.push([child, (stored = {})]);
      else stored = leaf(child);
      defineKey(target, key, stored);
    }
  }
  return copy;
}

/** Defined rather than assigned, so a key named `__proto__` stays an ordinary key. */
function defineKey(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

type Declarations = Pick<
  ObservedRequest,
  "method" | "protocolRevision" | "clientInfo" | "capabilities" | "capabilitiesStoredAs"
>;

/** Where a body keeps its declarations, as {@link declarationSourceOf} finds them. */
export type DeclarationSource = {
  method: unknown;
  /** The declared protocol revision, before it is capped. */
  protocolRevision: unknown;
  clientInfo: unknown;
  capabilities: unknown;
};

/**
 * Where a body keeps its declarations. A legacy `initialize` keeps them in its
 * params; every request on the modern route, `initialize` included, keeps them
 * in its `_meta` envelope.
 *
 * The SDK routes an `initialize` as legacy unless it carries a valid modern
 * envelope (classifyRequestBody in src-Cqbh3MYc.mjs), and the envelope check
 * it uses is not exported. So the body is classified on its own, with no
 * headers: without headers there is nothing to cross-check, and the route
 * depends on the envelope alone. A header that fails a cross-check then
 * rejects the request without moving where its declarations are read.
 */
export function declarationSourceOf(body: unknown): DeclarationSource {
  const message = isObject(body) ? body : undefined;
  const params = isObject(message?.["params"]) ? message["params"] : undefined;
  const meta = isObject(params?.["_meta"]) ? params["_meta"] : undefined;
  const method = message?.["method"];
  const inParams =
    method === "initialize" &&
    classifyInboundRequest({ httpMethod: "POST", body: message }).kind !== "modern";
  return inParams
    ? {
        method,
        protocolRevision: params?.["protocolVersion"],
        clientInfo: params?.["clientInfo"],
        capabilities: params?.["capabilities"],
      }
    : {
        method,
        protocolRevision: meta?.[PROTOCOL_VERSION_META_KEY],
        clientInfo: meta?.[CLIENT_INFO_META_KEY],
        capabilities: meta?.[CLIENT_CAPABILITIES_META_KEY],
      };
}

/**
 * The declarations a body carries, capped for storage. Nothing else in the
 * body is read, so tool arguments never reach a stored row.
 */
export function declarationsOf(body: unknown): Declarations {
  const source = declarationSourceOf(body);
  return {
    method: capString(source.method),
    protocolRevision: capString(source.protocolRevision),
    clientInfo: clientInfoOf(source.clientInfo),
    ...storeCapabilities(source.capabilities),
  };
}

function clientInfoOf(value: unknown): StoredClientInfo | null {
  if (value === undefined || value === null) return null;
  const info = isObject(value) ? value : {};
  return {
    name: capString(info["name"]),
    version: capString(info["version"]),
    title: capString(info["title"]),
  };
}

/**
 * First 16 hex characters of the SHA-256 of the shape as canonical JSON, the
 * same construction as the report's shape id (pilot spec, schema sketch), so
 * key order never changes it.
 */
export async function shapeIdOf(
  shape: Pick<
    ObservedRequest,
    "era" | "protocolRevision" | "clientInfo" | "capabilities" | "capabilitiesStoredAs"
  >,
): Promise<string> {
  const canonical = canonicalJson({
    era: shape.era,
    protocolRevision: shape.protocolRevision,
    clientInfo: shape.clientInfo,
    capabilities: shapeCapabilities(shape),
  });
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(canonical));
  return [...new Uint8Array(digest).slice(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Capabilities as the shape id sees them. A key list is stored in the order
 * received, which canonical JSON keeps, because it is an array; sorted here, so
 * two clients that send the same keys in another order share a shape.
 */
function shapeCapabilities(
  shape: Pick<ObservedRequest, "capabilities" | "capabilitiesStoredAs">,
): unknown {
  if (shape.capabilitiesStoredAs !== "key-list") return shape.capabilities;
  const list = shape.capabilities as TruncatedCapabilities;
  return { ...list, keys: list.keys.toSorted() };
}

/**
 * The Accept header reduced to the four values the pilot spec lists. A
 * wildcard is "neither", because the SDK's legacy leg refuses `*\/*` too
 * (ADR-0001, evidence 6). An absent header is also "neither".
 */
export function acceptPreference(header: string | null): AcceptPreference {
  const types = new Set(
    (header ?? "").split(",").map((part) => (part.split(";")[0] ?? "").trim().toLowerCase()),
  );
  const json = types.has("application/json");
  const sse = types.has("text/event-stream");
  if (json && sse) return "both";
  if (json) return "json";
  if (sse) return "sse";
  return "neither";
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
