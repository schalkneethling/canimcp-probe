import {
  classifyInboundRequest,
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { canonicalJson } from "./canonical-json.ts";
import type {
  AcceptPreference,
  CapabilitiesForm,
  ObservedRequest,
  StoredClientInfo,
  StoredString,
  TruncatedCapabilities,
} from "./observation.ts";

/** Pilot spec, section 6: every stored string is capped at 200 characters. */
const STRING_MAX_CHARACTERS = 200;
/** Pilot spec, section 6: capabilities are capped at 8 KiB of serialised JSON. */
export const CAPABILITIES_MAX_BYTES = 8 * 1024;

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

/**
 * Capabilities verbatim when their JSON fits in 8 KiB. Over the cap, the
 * top-level keys in the order received: a key over 200 characters is left out,
 * and keys are added until one more would take the stored value over 8 KiB.
 * `keys_complete` is false if any key was left out.
 */
export function capCapabilities(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  // Capabilities are an object by the MCP schema. Anything else could be free
  // text, so only its type is kept, as for a string field that is not a string.
  if (!isObject(value)) return { _type: Array.isArray(value) ? "array" : typeof value };
  if (byteLength(JSON.stringify(value)) <= CAPABILITIES_MAX_BYTES) return value;

  const received = Object.keys(value);
  const keys: string[] = [];
  // Measured with `false`, the longer of the two flags, so the final value fits
  // whichever flag it ends with.
  const sizeWith = (candidate: string[]) =>
    byteLength(JSON.stringify({ _truncated: true, keys: candidate, keys_complete: false }));
  for (const key of received) {
    if (characterLength(key) > STRING_MAX_CHARACTERS) continue;
    if (sizeWith([...keys, key]) > CAPABILITIES_MAX_BYTES) break;
    keys.push(key);
  }
  const truncated: TruncatedCapabilities = {
    _truncated: true,
    keys,
    keys_complete: keys.length === received.length,
  };
  return truncated;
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
  const capabilities = capCapabilities(source.capabilities);
  return {
    method: capString(source.method),
    protocolRevision: capString(source.protocolRevision),
    clientInfo: clientInfoOf(source.clientInfo),
    capabilities,
    capabilitiesStoredAs: capabilitiesFormOf(source.capabilities, capabilities),
  };
}

/** `capCapabilities` returns the very object it was given only when it keeps it verbatim. */
function capabilitiesFormOf(received: unknown, stored: unknown): CapabilitiesForm {
  if (stored === null) return null;
  if (!isObject(received)) return "type-only";
  return stored === received ? "verbatim" : "key-list";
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
