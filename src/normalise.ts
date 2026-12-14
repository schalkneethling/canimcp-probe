import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { canonicalJson } from "./canonical-json.ts";
import type {
  AcceptPreference,
  Classification,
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
  "method" | "protocolRevision" | "clientInfo" | "capabilities"
>;

/**
 * The declarations a body carries. A legacy `initialize` carries them in its
 * params; every request on the modern route, `initialize` included, carries
 * them in its `_meta` envelope, because the SDK routes an `initialize` with a
 * valid envelope as modern (src-Cqbh3MYc.mjs line 5188). Nothing else in the
 * body is read, so tool arguments never reach a stored row.
 */
export function declarationsOf(body: unknown, classification?: Classification): Declarations {
  const message = isObject(body) ? body : undefined;
  const params = isObject(message?.["params"]) ? message["params"] : undefined;
  const meta = isObject(params?.["_meta"]) ? params["_meta"] : undefined;
  const method = message?.["method"];
  const fromInitialize = method === "initialize" && classification?.kind !== "modern";
  const source = fromInitialize ? params : meta;
  return {
    method: capString(method),
    protocolRevision: capString(
      fromInitialize ? params?.["protocolVersion"] : meta?.[PROTOCOL_VERSION_META_KEY],
    ),
    clientInfo: clientInfoOf(source?.[fromInitialize ? "clientInfo" : CLIENT_INFO_META_KEY]),
    capabilities: capCapabilities(
      source?.[fromInitialize ? "capabilities" : CLIENT_CAPABILITIES_META_KEY],
    ),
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
  shape: Pick<ObservedRequest, "era" | "protocolRevision" | "clientInfo" | "capabilities">,
): Promise<string> {
  const canonical = canonicalJson({
    era: shape.era,
    protocolRevision: shape.protocolRevision,
    clientInfo: shape.clientInfo,
    capabilities: shape.capabilities,
  });
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(canonical));
  return [...new Uint8Array(digest).slice(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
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
