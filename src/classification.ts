import type { InboundClassificationOutcome } from "@modelcontextprotocol/server";
import type { Classification, ObservedRequest } from "./observation.ts";

/**
 * Copies the SDK's outcome into the probe's own type. The classified message,
 * the rejection message and its data are left behind, because each can carry
 * client text. A legacy route's `requestedVersion` and a modern route's
 * `revision` are left behind too: either can come from the MCP-Protocol-Version
 * header, whose value is never stored, and neither is capped. The row's
 * `protocolRevision` holds the version the body names, capped.
 */
export function classificationOf(outcome: InboundClassificationOutcome): Classification {
  switch (outcome.kind) {
    case "legacy":
      return { kind: "legacy", reason: outcome.reason };
    case "modern":
      return {
        kind: "modern",
        messageKind: outcome.messageKind,
        era: outcome.classification.era,
      };
    case "reject":
      return {
        kind: "reject",
        rung: outcome.rung,
        cell: outcome.cell,
        code: outcome.code,
        httpStatus: outcome.httpStatus,
      };
  }
}

/** The era a row is counted under: the classifier's era on a modern route, legacy on a legacy route. */
export function eraOf(classification: Classification): ObservedRequest["era"] {
  if (classification.kind === "modern") return classification.era;
  if (classification.kind === "legacy") return "legacy";
  return null;
}
