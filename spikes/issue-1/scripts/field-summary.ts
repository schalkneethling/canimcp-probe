// Summarises a field-test log (issue #2) as Markdown that can be pasted into
// docs/findings/field-test-2026-12.md.
//
// Usage: node scripts/field-summary.ts <log-file> [--canimcp <path-to-canimcp-checkout>]
//
// With --canimcp, the list of clientInfo names also shows how each name
// matches canimcp's client records (scripts/canimcp-match.ts), and lists the
// names that need an alias.
//
// The log file is `wrangler dev` output saved with `tee`; see
// docs/findings/field-test-runbook.md. The script keeps only the field-log
// lines (src/field-log.ts) and ignores everything else in the file.
import type { ProbeRecord } from "../src/probe.ts";
import { FIELD_LOG_MARKER } from "../src/field-log.ts";
import {
  CanimcpCheckoutError,
  loadCanimcpClients,
  matchClient,
  type CanimcpClient,
} from "./canimcp-match.ts";

/** One field-log line. The record fields come from ProbeRecord so the two cannot drift apart. */
export type FieldEntry = Pick<ProbeRecord, "headers" | "declared" | "classification" | "reply"> & {
  fieldLog: 1;
  timestamp: string;
  method: string;
  path: string;
};

export type Sequence = {
  /** In arrival order. */
  entries: FieldEntry[];
};

/** Every fact is a string. A missing value is the word `absent`, never an empty string. */
export type ClientFacts = {
  name: string;
  userAgent: string;
  protocolRevisionSent: string;
  conveyedBy: string;
  clientInfo: string;
  capabilities: string;
  discoverFirst: string;
  getStream: string;
  sessionIdEchoed: string;
  initializedSent: string;
  deleteSent: string;
  accept: string;
  origin: string;
  optionsFirst: string;
  sent20260728: string;
  erasSeen: string;
  fellBack: string;
};

const MODERN_VERSION = "2026-07-28";
const ABSENT = "absent";

/**
 * A client that stays silent for longer than this starts a new sequence. It
 * separates two runs of the same client when the owner did not use a fresh log
 * file for each. Five minutes is far above the 60-second correlation window
 * the issue asks about.
 */
const SEQUENCE_GAP_MS = 5 * 60 * 1000;

/** Picks the field-log lines out of mixed wrangler output, in file order. */
export function parseFieldLog(text: string): FieldEntry[] {
  const entries: FieldEntry[] = [];
  for (const line of text.split("\n")) {
    // wrangler may put a prefix in front of console output, so search for the
    // marker instead of requiring it at the start of the line.
    const start = line.indexOf(FIELD_LOG_MARKER);
    if (start === -1) continue;
    try {
      const parsed: unknown = JSON.parse(line.slice(start));
      if (isFieldEntry(parsed)) entries.push(parsed);
    } catch {
      // A truncated or garbled line; skip it.
    }
  }
  return entries;
}

function isFieldEntry(value: unknown): value is FieldEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    entry["fieldLog"] === 1 &&
    typeof entry["timestamp"] === "string" &&
    !Number.isNaN(Date.parse(entry["timestamp"])) &&
    typeof entry["method"] === "string" &&
    hasNullableStrings(entry["headers"], [
      "protocolVersion",
      "sessionId",
      "origin",
      "accept",
      "userAgent",
    ]) &&
    hasNullableStrings(entry["declared"], [
      "method",
      "envelopeProtocolVersion",
      "initializeProtocolVersion",
    ]) &&
    isObject(entry["classification"]) &&
    typeof entry["classification"]["kind"] === "string" &&
    isObject(entry["reply"]) &&
    typeof entry["reply"]["status"] === "number" &&
    hasNullableStrings(entry["reply"], ["mintedSessionId"]) &&
    (entry["reply"]["errorCode"] === null || typeof entry["reply"]["errorCode"] === "number")
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * True when `value` is an object and each named field is a string or null.
 * The renderer reads these fields directly, so a line that lacks one would
 * otherwise crash the whole report instead of being skipped.
 */
function hasNullableStrings(value: unknown, keys: readonly string[]): boolean {
  return (
    isObject(value) && keys.every((key) => value[key] === null || typeof value[key] === "string")
  );
}

type OpenSequence = Sequence & {
  userAgent: string | null;
  /** `name@version` from the first clientInfo seen, or null while none has been. */
  clientKey: string | null;
  lastTime: number;
};

/**
 * Groups requests into one sequence per client run. The rules, in order:
 *
 * 1. A request that sends an `Mcp-Session-Id` joins the sequence that was
 *    given that id (the probe minted it, or an earlier request carried it).
 *    This also ties a proxy's requests to the right run even when its user
 *    agent differs between requests.
 * 2. Otherwise it joins the most recent sequence with the same `User-Agent`
 *    that has been active within the last five minutes and does not conflict
 *    on `clientInfo`. Two clientInfo values conflict when their name or
 *    version differ, so one client at two versions makes two sequences. A
 *    request with no clientInfo (GET, DELETE, OPTIONS, a legacy tools/call)
 *    conflicts with nothing, so it joins on user agent alone.
 * 3. Otherwise it starts a new sequence.
 *
 * Known limit: two different clients that share a user agent and run inside
 * five minutes of each other can be merged, and so can two starts of the same
 * client. A request with no session id and no clientInfo (a GET, say) joins
 * the most recent sequence with its user agent, which may be the wrong one
 * when a proxy opens several connections. A new `initialize` cannot simply
 * start a new sequence, because a client that falls back sends one after its
 * `server/discover` and both belong to the same run. The runbook asks for one log file
 * per client run to avoid this.
 */
export function groupSequences(entries: readonly FieldEntry[]): Sequence[] {
  const ordered = entries
    .map((entry, index) => ({ entry, index, time: Date.parse(entry.timestamp) }))
    .sort((a, b) => a.time - b.time || a.index - b.index);
  const sequences: OpenSequence[] = [];
  const bySession = new Map<string, OpenSequence>();

  for (const { entry, time } of ordered) {
    const sessionId = entry.headers.sessionId;
    const entryKey = clientKeyOf(entry);
    let sequence = sessionId === null ? undefined : bySession.get(sessionId);
    // The most recently active eligible sequence, not the most recently
    // created one: a request that joined an older sequence by session id
    // makes that sequence the most recent again.
    sequence ??= sequences
      .filter(
        (candidate) =>
          candidate.userAgent === entry.headers.userAgent &&
          time - candidate.lastTime <= SEQUENCE_GAP_MS &&
          (entryKey === null || candidate.clientKey === null || candidate.clientKey === entryKey),
      )
      .reduce<OpenSequence | undefined>(
        (latest, candidate) =>
          latest === undefined || candidate.lastTime >= latest.lastTime ? candidate : latest,
        undefined,
      );
    if (sequence === undefined) {
      sequence = {
        entries: [],
        userAgent: entry.headers.userAgent,
        clientKey: null,
        lastTime: time,
      };
      sequences.push(sequence);
    }
    sequence.entries.push(entry);
    sequence.lastTime = time;
    sequence.clientKey ??= entryKey;
    for (const id of [sessionId, entry.reply.mintedSessionId]) {
      if (id !== null && !bySession.has(id)) bySession.set(id, sequence);
    }
  }
  return sequences;
}

function clientInfoOf(entry: FieldEntry): Record<string, unknown> | null {
  const info = entry.declared.clientInfo;
  return typeof info === "object" && info !== null ? (info as Record<string, unknown>) : null;
}

function clientKeyOf(entry: FieldEntry): string | null {
  const info = clientInfoOf(entry);
  return info === null ? null : `${String(info["name"])}@${String(info["version"])}`;
}

export function factsOf(sequence: Sequence): ClientFacts {
  const { entries } = sequence;
  const posts = entries.filter((entry) => entry.method === "POST");
  const methodsSent = posts.flatMap((entry) =>
    entry.declared.method === null ? [] : [entry.declared.method],
  );

  const versions = unique(
    entries.flatMap(({ declared, headers }) => [
      declared.initializeProtocolVersion,
      declared.envelopeProtocolVersion,
      headers.protocolVersion,
    ]),
  );
  const conveyed = [
    entries.some((entry) => entry.declared.initializeProtocolVersion !== null) && "initialize",
    entries.some((entry) => entry.declared.envelopeProtocolVersion !== null) && "per-request _meta",
    entries.some((entry) => entry.headers.protocolVersion !== null) &&
      "MCP-Protocol-Version header",
  ].filter((label) => label !== false);

  const infos = unique(
    entries.map((entry) =>
      entry.declared.clientInfo == null ? null : stringify(entry.declared.clientInfo),
    ),
  );
  const capabilities = unique(
    entries.map((entry) =>
      entry.declared.clientCapabilities == null
        ? null
        : stringify(entry.declared.clientCapabilities),
    ),
  );
  const names = entries.flatMap((entry) => {
    const name = clientInfoOf(entry)?.["name"];
    return typeof name === "string" ? [name] : [];
  });

  const minted = entries.flatMap((entry) =>
    entry.reply.mintedSessionId === null ? [] : [entry.reply.mintedSessionId],
  );
  const echoed = entries.some(
    (entry) => entry.headers.sessionId !== null && minted.includes(entry.headers.sessionId),
  );

  // A CORS preflight carries the browser's own Accept header, not the
  // client's, so it never stands in for the client's preference.
  const nonPreflight = entries.filter((entry) => entry.method !== "OPTIONS");
  const acceptSource = posts.length > 0 ? posts : nonPreflight;
  const accepts = unique(acceptSource.map((entry) => entry.headers.accept));
  const onlyPreflight = entries.length > 0 && nonPreflight.length === 0;

  const eras = unique(
    entries.flatMap(({ classification }) => {
      // The SDK routes every GET, DELETE and OPTIONS to the legacy path with
      // the reason "http-method", whichever era the client speaks, so those
      // requests say nothing about the client's era.
      if (classification.kind === "legacy")
        return classification.reason === "http-method" ? [] : ["legacy"];
      if (classification.kind === "modern") return [classification.era];
      return [];
    }),
  );
  const firstOptions = entries.findIndex((entry) => entry.method === "OPTIONS");

  return {
    name: names[0] ?? ABSENT,
    userAgent: unique(entries.map((entry) => entry.headers.userAgent)).join("; ") || ABSENT,
    protocolRevisionSent: versions.join(", ") || ABSENT,
    conveyedBy: conveyed.join(", ") || ABSENT,
    clientInfo: infos.join("; ") || ABSENT,
    capabilities: capabilities.join("; ") || ABSENT,
    discoverFirst:
      methodsSent.length === 0
        ? ABSENT
        : methodsSent[0] === "server/discover"
          ? "yes"
          : methodsSent.includes("server/discover")
            ? "no (called later)"
            : "no",
    getStream: getStreamOf(entries),
    sessionIdEchoed: minted.length === 0 ? `${ABSENT} (no session id was minted)` : yesNo(echoed),
    initializedSent: yesNo(methodsSent.includes("notifications/initialized")),
    deleteSent: yesNo(entries.some((entry) => entry.method === "DELETE")),
    accept: onlyPreflight
      ? `${ABSENT} (only OPTIONS arrived)`
      : accepts.map((value) => `${value} (${acceptPreference(value)})`).join("; ") || ABSENT,
    origin: unique(entries.map((entry) => entry.headers.origin)).join(", ") || ABSENT,
    optionsFirst: firstOptions === 0 ? "yes" : firstOptions > 0 ? "no (OPTIONS came later)" : "no",
    sent20260728: yesNo(versions.includes(MODERN_VERSION)),
    erasSeen: eras.join(", ") || ABSENT,
    fellBack: yesNo(fellBack(entries)),
  };
}

/**
 * "yes" only when the probe answered a GET with a 2xx status, so a stream was
 * actually opened. A GET the probe rejected is reported as an attempt with its
 * status, because the client asked for a stream but did not get one.
 */
function getStreamOf(entries: readonly FieldEntry[]): string {
  const gets = entries.filter((entry) => entry.method === "GET");
  if (gets.length === 0) return "no";
  if (gets.some((entry) => entry.reply.status >= 200 && entry.reply.status < 300)) return "yes";
  const statuses = unique(gets.map((entry) => String(entry.reply.status)));
  return `attempted, not opened (answered ${statuses.join(", ")})`;
}

/** True when a request the probe saw as modern or rejected is followed by a legacy initialize. */
function fellBack(entries: readonly FieldEntry[]): boolean {
  const firstAttempt = entries.findIndex(
    ({ classification }) => classification.kind === "modern" || classification.kind === "reject",
  );
  if (firstAttempt === -1) return false;
  return entries
    .slice(firstAttempt + 1)
    .some(
      ({ classification }) =>
        classification.kind === "legacy" && classification.reason === "initialize",
    );
}

function acceptPreference(value: string): string {
  const tokens = value.split(",").map((token) => token.split(";")[0]?.trim().toLowerCase());
  const json = tokens.includes("application/json");
  const sse = tokens.includes("text/event-stream");
  return json && sse ? "JSON and SSE" : json ? "JSON only" : sse ? "SSE only" : "neither";
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function unique(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => value != null && value !== ""))];
}

function stringify(value: unknown): string {
  return JSON.stringify(value);
}

const SUMMARY_COLUMNS: readonly (readonly [string, keyof ClientFacts])[] = [
  ["Client (clientInfo name)", "name"],
  ["Protocol revision sent", "protocolRevisionSent"],
  ["Conveyed by", "conveyedBy"],
  ["clientInfo as sent", "clientInfo"],
  ["Capabilities (verbatim)", "capabilities"],
  ["server/discover first", "discoverFirst"],
  ["GET stream opened", "getStream"],
  ["Session id echoed", "sessionIdEchoed"],
  ["notifications/initialized sent", "initializedSent"],
  ["DELETE sent", "deleteSent"],
  ["Accept", "accept"],
  ["Origin", "origin"],
  ["OPTIONS preflight first", "optionsFirst"],
  ["Sent 2026-07-28", "sent20260728"],
  ["Era(s) the probe saw", "erasSeen"],
  ["Fell back to legacy", "fellBack"],
];

/** Markdown for the findings document: a summary table, then one section per sequence. */
export type CanimcpData = { clients: readonly CanimcpClient[]; source: string };

export function renderMarkdown(sequences: readonly Sequence[], canimcp?: CanimcpData): string {
  if (sequences.length === 0) {
    return "No field-log lines were found in the file.\n";
  }
  const facts = sequences.map(factsOf);
  const lines: string[] = ["## Summary table", ""];
  lines.push(row(SUMMARY_COLUMNS.map(([label]) => label)));
  lines.push(row(SUMMARY_COLUMNS.map(() => "---")));
  for (const fact of facts) {
    lines.push(row(SUMMARY_COLUMNS.map(([, key]) => fact[key])));
  }

  sequences.forEach((sequence, index) => {
    const fact = facts[index] as ClientFacts;
    lines.push("", `## Sequence ${index + 1}: ${fact.name}`, "");
    lines.push(`User-Agent: ${fact.userAgent}`, "");
    lines.push(
      row([
        "#",
        "Time (UTC)",
        "Since first",
        "HTTP",
        "MCP method",
        "Version",
        "Session id",
        "Reply",
      ]),
    );
    lines.push(row(["---", "---", "---", "---", "---", "---", "---", "---"]));
    const first = secondOf(sequence.entries[0] as FieldEntry);
    sequence.entries.forEach((entry, position) => {
      const second = secondOf(entry);
      const sessionId = entry.headers.sessionId ?? entry.reply.mintedSessionId;
      lines.push(
        row([
          String(position + 1),
          `${new Date(second * 1000).toISOString().slice(0, 19)}Z`,
          `+${second - first} s`,
          entry.method,
          entry.declared.method ?? ABSENT,
          unique([
            entry.declared.initializeProtocolVersion,
            entry.declared.envelopeProtocolVersion,
            entry.headers.protocolVersion,
          ]).join(", ") || ABSENT,
          sessionId === null
            ? ABSENT
            : entry.headers.sessionId === null
              ? `${sessionId} (minted)`
              : sessionId,
          entry.reply.errorCode === null
            ? String(entry.reply.status)
            : `${entry.reply.status} (${entry.reply.errorCode})`,
        ]),
      );
    });
  });

  const names = unique(facts.map((fact) => (fact.name === ABSENT ? null : fact.name)));
  lines.push("", "## clientInfo names seen", "");
  if (canimcp === undefined || names.length === 0) {
    lines.push(...(names.length === 0 ? [ABSENT] : names.map((name) => `- ${name}`)));
    return `${lines.join("\n")}\n`;
  }
  lines.push(`Compared against ${canimcp.source} (${canimcp.clients.length} clients).`, "");
  lines.push(row(["clientInfo name", "canimcp id", "Matched by"]), row(["---", "---", "---"]));
  const matches = names.map((name) => ({ name, match: matchClient(name, canimcp.clients) }));
  for (const { name, match } of matches) {
    lines.push(row([name, match?.id ?? ABSENT, match?.via ?? "no match"]));
  }
  // The issue asks for names that match neither a clientInfo_name nor a slug,
  // and canimcp's ingest accepts a slug match, so only unmatched names need an
  // alias. Slug-only matches are listed apart: they resolve today, but an
  // exact clientInfo_name would make the match explicit.
  const needAlias = matches.filter(({ match }) => match === null);
  const slugOnly = matches.filter(({ match }) => match?.via === "slug");
  lines.push("", "## Names that need an alias", "");
  lines.push(
    ...(needAlias.length === 0
      ? ["None. Every name matched a canimcp record."]
      : needAlias.map(({ name }) => `- ${name} (no match)`)),
  );
  if (slugOnly.length > 0) {
    lines.push("", "## Names matched only by slug (an exact alias is optional)", "");
    lines.push(...slugOnly.map(({ name, match }) => `- ${name} (matches ${match!.id} by slug)`));
  }
  return `${lines.join("\n")}\n`;
}

/** Whole seconds since the epoch, truncated, so the timestamps match the "accurate to the second" criterion. */
function secondOf(entry: FieldEntry): number {
  return Math.floor(Date.parse(entry.timestamp) / 1000);
}

function row(cells: readonly string[]): string {
  return `| ${cells.map(cell).join(" | ")} |`;
}

function cell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ") || ABSENT;
}

async function main(argv: readonly string[]): Promise<number> {
  // parseArgs: https://nodejs.org/api/util.html#utilparseargsconfig
  const { parseArgs } = await import("node:util");
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: { canimcp: { type: "string" } },
    allowPositionals: true,
  });
  const [path] = positionals;
  if (path === undefined) {
    console.error(
      "Usage: node scripts/field-summary.ts <log-file> [--canimcp <path-to-canimcp-checkout>]",
    );
    return 2;
  }
  let canimcp: CanimcpData | undefined;
  if (values.canimcp !== undefined) {
    try {
      canimcp = await loadCanimcpClients(values.canimcp);
    } catch (error) {
      if (!(error instanceof CanimcpCheckoutError)) throw error;
      console.error(error.message);
      return 2;
    }
  }
  // Loaded here, not at the top, so the pure functions above can also be
  // imported by the Vitest tests that run inside workerd.
  const { readFileSync } = await import("node:fs");
  let log: string;
  try {
    log = readFileSync(path, "utf8");
  } catch (error) {
    console.error(
      `Cannot read ${path}: ${(error as NodeJS.ErrnoException).code ?? "unknown error"}`,
    );
    return 2;
  }
  const sequences = groupSequences(parseFieldLog(log));
  process.stdout.write(renderMarkdown(sequences, canimcp));
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
