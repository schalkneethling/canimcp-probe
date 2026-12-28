import type {
  CapabilitiesForm,
  HeaderFact,
  ObservedRequest,
  SessionIdFact,
  StoredString,
  TruncatedCapabilities,
} from "./observation.ts";
import { forgetCommand } from "./forget.ts";
import type { EncounterView } from "./encounter.ts";
import { REPORTER_LABEL_HEADER } from "./edge.ts";
import privacyLists from "./privacy-lists.json" with { type: "json" };

const NO_LABEL = `(none; a client can send one in the ${REPORTER_LABEL_HEADER} header, or in the URL as /mcp/r/<label>)`;

/**
 * What became of this request's row when the tool answered: stored, failed
 * (the write was rejected, which does not prove that nothing was committed),
 * not stored because its reporter label or the whole probe reached a daily
 * cap, or still to be written after the reply, as for a request in a legacy
 * JSON-RPC batch, whose reply the probe only knows once every call is answered.
 */
export type RowStorage = "stored" | "failed" | "capped" | "after-reply";

/** What the tool text needs besides the request itself. */
export type ToolTextContext = {
  /** Where a developer sends a deletion request (forget.ts). */
  forgetUrl: string;
  /** How many days the probe keeps a row (`RETENTION_DAYS`). */
  retentionDays: number;
  /** What became of this request's row when the tool answered. */
  storage: RowStorage;
  /** The legacy session this request belongs to; `null` for any other request. */
  encounter: EncounterView | null;
};

/** What became of an observation, for a client that shows the tool's JSON and not its text. */
export type StorageFacts = {
  status: RowStorage;
  /** The outcome in words, with the retention period if there is one. */
  message: string;
  /** The command that deletes the observation; `null` when it was not stored. */
  deleteCommand: string | null;
};

/**
 * What the JSON says about storage. The text is built from the same facts, so
 * the two cannot disagree. A row a daily cap refused was never stored, so
 * there is nothing to keep or delete.
 */
export function storageFacts(
  observationId: string,
  { forgetUrl, retentionDays, storage }: Omit<ToolTextContext, "encounter">,
): StorageFacts {
  if (storage === "capped") {
    return {
      status: storage,
      message: "the probe did not store this observation, because a daily cap was reached",
      deleteCommand: null,
    };
  }
  return {
    status: storage,
    message: RETENTION_TEXT[storage](retentionDays),
    deleteCommand: forgetCommand(forgetUrl, observationId),
  };
}

/**
 * The text `describe_observation` returns: one `Label: value` pair per line,
 * with no alignment and no table, so it reads the same in a terminal and in a
 * client that renders markdown.
 */
export function describeObservation(
  observed: ObservedRequest,
  { encounter, ...context }: ToolTextContext,
): string {
  const { message, deleteCommand } = storageFacts(observed.observationId, context);
  const lines: [string, string][] = [
    ["Observation id", observed.observationId],
    ["Received at", observed.receivedAt],
    ["Protocol revision", storedString(observed.protocolRevision)],
    ["Era", observed.era ?? "(not known)"],
    ["Method", storedString(observed.method)],
    ...clientInfoLines(observed.clientInfo),
    ["Capabilities", capabilities(observed.capabilities, observed.capabilitiesStoredAs)],
    ["Protocol version header", headerFact(observed.headers.protocolVersion)],
    ["Method header", headerFact(observed.headers.method)],
    ["Name header", headerFact(observed.headers.name)],
    ["Session id header", SESSION_ID_TEXT[observed.headers.sessionId]],
    ...(encounter === null ? [] : encounterLines(encounter)),
    ["HTTP method", observed.httpMethod],
    ["Accept", observed.accept],
    ["Origin", observed.origin],
    ["Reporter label", observed.reporterLabel ?? NO_LABEL],
    ["Shape id", observed.shapeId ?? "(none)"],
    // A tools/call row is stored before the tool answers, so this reports the
    // outcome, except in a batch, whose row is written after the reply. A row
    // a daily cap refused has no command.
    ...(deleteCommand === null
      ? [["Stored", "no (daily cap)"] satisfies [string, string]]
      : ([
          ["Retention", message],
          ["Delete this observation", deleteCommand],
        ] satisfies [string, string][])),
    ["Never recorded by the probe", privacyLists.neverRecorded.join("; ")],
  ];
  return lines.map(([label, value]) => `${label}: ${value}`).join("\n");
}

/**
 * What the Retention line says for each outcome. A rejected write can still
 * have been committed (D1's retry guidance), so a failed write is reported as
 * unconfirmed, and its deletion command stays.
 */
const RETENTION_TEXT: Record<Exclude<RowStorage, "capped">, (days: number) => string> = {
  stored: (days) => `the probe stored this observation, and deletes it after ${days} days`,
  failed: (days) =>
    `the probe could not confirm that it stored this observation; if it did, it deletes it after ${days} days`,
  "after-reply": (days) =>
    `the probe stores this observation after it replies, unless the write fails or a daily cap refuses it; if it is stored, it deletes it after ${days} days. If the command below answers 404, run it again after a few seconds`,
};

const SESSION_ID_TEXT: Record<SessionIdFact, string> = {
  absent: "absent",
  minted: "minted by the probe",
  foreign: "present, not minted by the probe",
};

/** Why a legacy request could not be joined to its session's initialize declaration. */
const NOT_JOINED_BECAUSE: Record<SessionIdFact, string> = {
  absent:
    "the client sent no Mcp-Session-Id: the probe sends one only once it has stored the initialize, and the client must send it back",
  foreign: "the Mcp-Session-Id the client sent was not minted by the probe",
  minted: "the probe has no initialize request stored for this session",
};

/**
 * What a legacy request's session adds: the declaration its initialize made,
 * which a later legacy request does not repeat, and what else the client did.
 */
function encounterLines(encounter: EncounterView): [string, string][] {
  const echoed: [string, string] = [
    "Echoed session id",
    encounter.sessionId === "minted" ? "yes" : "no",
  ];
  const initialize = encounter.initialize;
  if (initialize === null) {
    return [
      echoed,
      [
        "Declaration",
        `not joined, because ${encounter.rowsRead ? NOT_JOINED_BECAUSE[encounter.sessionId] : "the probe could not read this session's stored requests"}`,
      ],
    ];
  }
  return [
    echoed,
    ["Declaration", "joined to this session's initialize request"],
    ["Negotiated version", storedString(initialize.reply.negotiatedRevision)],
    ["Declared protocol revision", storedString(initialize.protocolRevision)],
    ...clientInfoLines(initialize.clientInfo, "Declared client"),
    [
      "Declared capabilities",
      capabilities(initialize.capabilities, initialize.capabilitiesStoredAs),
    ],
    ["Sent notifications/initialized", encounter.sentInitialized ? "yes" : "no"],
    ["Method sequence", methodSequence(encounter.methods)],
  ];
}

/**
 * The most steps the method sequence shows, so one tool call's text stays
 * bounded however long a session runs. The handshake and first calls are what
 * the report needs; later steps are counted, not listed.
 */
const METHOD_SEQUENCE_LIMIT = 50;

function methodSequence(methods: readonly StoredString[]): string {
  const shown = methods.slice(0, METHOD_SEQUENCE_LIMIT).map(storedString).join(", ");
  const hidden = methods.length - METHOD_SEQUENCE_LIMIT;
  return hidden > 0 ? `${shown}, and ${hidden} more` : shown;
}

function clientInfoLines(
  clientInfo: ObservedRequest["clientInfo"],
  label = "Client",
): [string, string][] {
  if (clientInfo === null) return [[`${label} info`, "(not sent)"]];
  return [
    [`${label} name`, storedString(clientInfo.name)],
    [`${label} version`, storedString(clientInfo.version)],
    [`${label} title`, storedString(clientInfo.title)],
  ];
}

/**
 * A stored string as a reader should see it. A plain token prints as is; any
 * other string is quoted as JSON, which shows an empty string as `""` and
 * keeps a line break the client sent from starting a new line.
 */
function storedString(value: StoredString): string {
  if (value === null) return "(not sent)";
  if (typeof value === "string") return /^[\w.:/@+-]+$/.test(value) ? value : JSON.stringify(value);
  if ("_truncated" in value) return "(longer than 200 characters, not stored)";
  return `(a value of type ${value._type}, not stored)`;
}

/** Read by the form the probe recorded, never by the value's own keys, which the client chose. */
function capabilities(value: unknown, form: CapabilitiesForm): string {
  if (form === null) return "(not sent)";
  if (form === "type-only") return storedString(value as { _type: string });
  if (form === "key-list") {
    const list = value as TruncatedCapabilities;
    const complete = list.keys_complete ? "complete" : "incomplete";
    return `(over 8 KiB, not stored; ${complete} list of top-level keys: ${JSON.stringify(list.keys)})`;
  }
  return JSON.stringify(value);
}

function headerFact(fact: HeaderFact): string {
  if (!fact.present) return "absent";
  if (fact.matchesBody === null) return "present, nothing in the body to compare it with";
  return fact.matchesBody ? "present, agrees with the body" : "present, disagrees with the body";
}
