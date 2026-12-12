import type { ProbeRecord } from "./probe.ts";

/**
 * Field-log mode, for the issue #2 field test. When it is on, the Worker
 * writes one JSON line per /mcp request to `console.log`, so the owner can tee
 * `wrangler dev` output to a file and scripts/field-summary.ts can pick the
 * lines out by their leading `"fieldLog":1` key.
 *
 * It is switched on with `wrangler dev --local --var FIELD_LOG:1`. The
 * `--var KEY:VALUE` form is listed in `wrangler dev --help` ("A key-value pair
 * to be injected into the script as a variable") and is split on the first
 * colon by collectKeyValues in node_modules/wrangler/wrangler-dist/cli.js. The
 * variable is deliberately absent from wrangler.jsonc, but that alone does not
 * keep it local: `wrangler deploy --var`, `wrangler versions upload --var` and
 * a dashboard variable can all set it. So the Worker also requires a loopback
 * hostname (see `isFieldLogRequest`), which a deployed Worker never receives.
 */
export const FIELD_LOG_ENV = "FIELD_LOG";

/** The marker key every field-log line starts with. */
export const FIELD_LOG_MARKER = '{"fieldLog":1,';

/**
 * Not read from the generated `Env` type, because the variable is not in
 * wrangler.jsonc and so `wrangler types` does not know it.
 */
export type FieldLogEnv = { FIELD_LOG?: string };

export function isFieldLogEnabled(env: object): boolean {
  return (env as FieldLogEnv)[FIELD_LOG_ENV] === "1";
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Field-log mode applies to `/mcp` requests addressed to a loopback hostname,
 * and only when FIELD_LOG is "1". `URL.hostname` keeps the brackets of an IPv6
 * address, so `[::1]` is the form to compare.
 */
export function isFieldLogRequest(url: URL, env: object): boolean {
  return url.pathname === "/mcp" && LOOPBACK_HOSTNAMES.has(url.hostname) && isFieldLogEnabled(env);
}

export type FieldLogContext = {
  /** UTC ISO timestamp taken when the request arrived. */
  receivedAt: string;
  path: string;
};

/**
 * Builds the line from an explicit allow-list. It never spreads the record, so
 * `rawBody`, tool-call arguments and every header not named here (including
 * Authorization and Cookie) cannot reach the log by accident. `declared` holds
 * only the client's own declarations (method, versions, clientInfo,
 * capabilities), not `params.arguments`.
 */
export function fieldLogLine(record: ProbeRecord, context: FieldLogContext): string {
  const { headers, declared, classification, reply } = record;
  return JSON.stringify({
    fieldLog: 1,
    timestamp: context.receivedAt,
    method: record.httpMethod,
    path: context.path,
    headers: {
      protocolVersion: headers.protocolVersion,
      mcpMethod: headers.mcpMethod,
      mcpName: headers.mcpName,
      sessionId: headers.sessionId,
      origin: headers.origin,
      accept: headers.accept,
      userAgent: headers.userAgent,
      contentType: headers.contentType,
    },
    declared: {
      method: declared.method,
      envelopeProtocolVersion: declared.envelopeProtocolVersion,
      initializeProtocolVersion: declared.initializeProtocolVersion,
      clientInfo: declared.clientInfo ?? null,
      clientCapabilities: declared.clientCapabilities ?? null,
    },
    classification,
    reply: {
      status: reply.status,
      errorCode: reply.errorCode,
      negotiatedProtocolVersion: reply.negotiatedProtocolVersion,
      mintedSessionId: reply.mintedSessionId,
    },
  });
}
