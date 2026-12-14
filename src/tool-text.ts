import type { HeaderFact, ObservedRequest, StoredString } from "./observation.ts";
import privacyLists from "./privacy-lists.json" with { type: "json" };
import { isObject } from "./normalise.ts";

/** Pilot spec, section 6. Issue #7 implements the purge. */
const RETENTION_DAYS = 90;

/**
 * The text `describe_observation` returns: one `Label: value` pair per line,
 * with no alignment and no table, so it reads the same in a terminal and in a
 * client that renders markdown.
 */
export function describeObservation(observed: ObservedRequest, forgetUrl: string): string {
  const lines: [string, string][] = [
    ["Observation id", observed.observationId],
    ["Received at", observed.receivedAt],
    ["Protocol revision", storedString(observed.protocolRevision)],
    ["Era", observed.era ?? "(not known)"],
    ["Method", storedString(observed.method)],
    ...clientInfoLines(observed.clientInfo),
    ["Capabilities", capabilities(observed.capabilities)],
    ["Protocol version header", headerFact(observed.headers.protocolVersion)],
    ["Method header", headerFact(observed.headers.method)],
    ["Name header", headerFact(observed.headers.name)],
    ["Session id header", observed.headers.sessionId.present ? "present" : "absent"],
    ["HTTP method", observed.httpMethod],
    ["Accept", observed.accept],
    ["Origin", observed.origin],
    ["Reporter label", observed.reporterLabel ?? "(none)"],
    ["Shape id", observed.shapeId ?? "(none)"],
    ["Retention", `this row is deleted after ${RETENTION_DAYS} days`],
    [
      "Delete this observation",
      `POST {"observation_id": "${observed.observationId}"} to ${forgetUrl}`,
    ],
    ["Never recorded", privacyLists.neverRecorded.join("; ")],
  ];
  return lines.map(([label, value]) => `${label}: ${value}`).join("\n");
}

function clientInfoLines(clientInfo: ObservedRequest["clientInfo"]): [string, string][] {
  if (clientInfo === null) return [["Client info", "(not sent)"]];
  return [
    ["Client name", storedString(clientInfo.name)],
    ["Client version", storedString(clientInfo.version)],
    ["Client title", storedString(clientInfo.title)],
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

function capabilities(value: unknown): string {
  if (value === null) return "(not sent)";
  if (isObject(value) && value["_truncated"] === true && Array.isArray(value["keys"])) {
    const complete = value["keys_complete"] === true ? "complete" : "incomplete";
    return `(over 8 KiB, not stored; ${complete} list of top-level keys: ${JSON.stringify(value["keys"])})`;
  }
  return JSON.stringify(value);
}

function headerFact(fact: HeaderFact): string {
  if (!fact.present) return "absent";
  if (fact.matchesBody === null) return "present, nothing in the body to compare it with";
  return fact.matchesBody ? "present, agrees with the body" : "present, disagrees with the body";
}
