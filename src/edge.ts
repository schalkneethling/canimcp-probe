/**
 * The HTTP edge the SDK leaves to the probe: paths, CORS and the probe's own
 * error replies (ADR-0001, consequence 6).
 */

/** Pilot spec, section 4: anything else in the label position is treated as no label. */
const REPORTER_LABEL = /^[A-Za-z0-9_-]{8,32}$/;

/**
 * The request headers a browser client may send, from ADR-0001 evidence 6: the
 * two the SDK checks, the three standard MCP headers it reads, and the session
 * id. The ADR marks the list provisional until it is settled against the MCP
 * specification's transport section.
 */
const CORS_ALLOWED_HEADERS = [
  "content-type",
  "accept",
  "mcp-protocol-version",
  "mcp-method",
  "mcp-name",
  "mcp-session-id",
].join(", ");

/** How long a browser may reuse a preflight answer, in seconds. */
const CORS_MAX_AGE_SECONDS = "600";

/**
 * `{ label }` for `/mcp` and `/mcp/r/<anything>`, or `null` for any other
 * path. An invalid label is served as no label, so a typo never breaks a
 * client's connection.
 */
export function routeOf(pathname: string): { label: string | null } | null {
  if (pathname === "/mcp") return { label: null };
  const match = /^\/mcp\/r\/([^/]*)$/.exec(pathname);
  if (match === null) return null;
  const candidate = match[1] ?? "";
  return { label: REPORTER_LABEL.test(candidate) ? candidate : null };
}

export function jsonRpcError(
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });
}

/** The answer to a preflight from an allowed Origin, or from a request with none. */
export function preflightResponse(origin: string | null): Response {
  const headers = new Headers({
    "access-control-allow-methods": "POST",
    "access-control-allow-headers": CORS_ALLOWED_HEADERS,
    "access-control-max-age": CORS_MAX_AGE_SECONDS,
  });
  addCorsHeaders(headers, origin);
  return new Response(null, { status: 204, headers });
}

/** Adds the CORS response headers when the request came with an allowed Origin. */
export function withCors(response: Response, origin: string | null): Response {
  if (origin === null) return response;
  const copy = new Response(response.body, response);
  addCorsHeaders(copy.headers, origin);
  return copy;
}

function addCorsHeaders(headers: Headers, origin: string | null): void {
  if (origin === null) return;
  headers.set("access-control-allow-origin", origin);
  // Retry-After is not a header browsers expose by default, and a 429 carries it.
  headers.set("access-control-expose-headers", "mcp-session-id, retry-after");
  headers.append("vary", "Origin");
}
