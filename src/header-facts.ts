import { PROTOCOL_VERSION_META_KEY } from "@modelcontextprotocol/server";
import { isObject } from "./normalise.ts";
import type { HeaderFact, ObservedRequest } from "./observation.ts";

/**
 * The body field each method's `Mcp-Name` header mirrors. Copied from the SDK
 * because it is not exported: MCP_NAME_HEADER_SOURCE in
 * node_modules/@modelcontextprotocol/server/dist/src-Cqbh3MYc.mjs (2.3.1),
 * line 5034. test/privacy.test.ts checks the result against the SDK's own
 * answer, so a drift on upgrade fails a test.
 */
const MCP_NAME_SOURCE: Record<string, string> = {
  "tools/call": "name",
  "prompts/get": "name",
  "resources/read": "uri",
  "tasks/get": "taskId",
  "tasks/update": "taskId",
  "tasks/cancel": "taskId",
};

// The SDK's Base64 sentinel for header values (src-Cqbh3MYc.mjs lines 4676-4678).
const BASE64_PREFIX = "=?base64?";
const BASE64_SUFFIX = "?=";
const BASE64_CANONICAL = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Presence and agreement of the three standard MCP headers, and presence of
 * the session id. The header values are compared here and then dropped: none
 * of them leaves this function.
 */
export function headerFactsOf(headers: Headers, body: unknown): ObservedRequest["headers"] {
  const message = isObject(body) ? body : undefined;
  const params = isObject(message?.["params"]) ? message["params"] : undefined;
  const meta = isObject(params?.["_meta"]) ? params["_meta"] : undefined;
  const method = typeof message?.["method"] === "string" ? message["method"] : undefined;

  // Own keys only, as the SDK checks, so a method such as `toString` has no source.
  const nameField =
    method !== undefined && Object.hasOwn(MCP_NAME_SOURCE, method)
      ? MCP_NAME_SOURCE[method]
      : undefined;
  const bodyName = nameField !== undefined ? params?.[nameField] : undefined;
  const bodyVersion = meta?.[PROTOCOL_VERSION_META_KEY];

  return {
    protocolVersion: fact(headers.get("mcp-protocol-version"), bodyVersion, trimOws),
    method: fact(headers.get("mcp-method"), method, trimOws),
    name: fact(headers.get("mcp-name"), bodyName, (value) => decodeSentinel(trimOws(value))),
    sessionId: { present: headers.has("mcp-session-id") },
  };
}

function fact(
  header: string | null,
  bodyValue: unknown,
  normalise: (value: string) => string | undefined,
): HeaderFact {
  if (header === null) return { present: false, matchesBody: null };
  if (typeof bodyValue !== "string") return { present: true, matchesBody: null };
  return { present: true, matchesBody: normalise(header) === bodyValue };
}

/**
 * RFC 9110 optional whitespace (space and tab) around a field value, removed in
 * linear time as the SDK's stripHttpOws does (src-Cqbh3MYc.mjs line 5069). A
 * regex with a trailing `[ \t]+$` takes quadratic time on a long run of spaces.
 */
function trimOws(value: string): string {
  const isOws = (index: number) => value[index] === " " || value[index] === "\t";
  let start = 0;
  while (start < value.length && isOws(start)) start += 1;
  let end = value.length;
  while (end > start && isOws(end - 1)) end -= 1;
  return value.slice(start, end);
}

/** The SDK's decodeMcpParamValue: `undefined` for a malformed sentinel, which never matches. */
function decodeSentinel(value: string): string | undefined {
  if (!(value.startsWith(BASE64_PREFIX) && value.endsWith(BASE64_SUFFIX))) return value;
  const encoded = value.slice(BASE64_PREFIX.length, value.length - BASE64_SUFFIX.length);
  if (!BASE64_CANONICAL.test(encoded)) return undefined;
  try {
    const bytes = Uint8Array.from(atob(encoded), (character) => character.codePointAt(0) ?? 0);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return undefined;
  }
}
