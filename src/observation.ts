import type { InboundLegacyRouteReason, InboundValidationRung } from "@modelcontextprotocol/server";

/**
 * A string as the probe stores it. `null` means the client did not send it, so
 * it stays distinct from an empty string. A string over 200 characters is
 * replaced by `{ _truncated: true }` (pilot spec, section 6). A value that is
 * not a string keeps only its type, never its content.
 */
export type StoredString = string | null | { _truncated: true } | { _type: string };

/** Capabilities over 8 KiB, reduced to their top-level keys (pilot spec, section 6). */
export type TruncatedCapabilities = {
  _truncated: true;
  keys: string[];
  keys_complete: boolean;
};

export type StoredClientInfo = {
  name: StoredString;
  version: StoredString;
  title: StoredString;
};

/**
 * Whether a header was present, and whether it agreed with the body. Never the
 * header's value. `matchesBody` is `null` when the body has nothing to compare
 * it with, or the header is absent.
 */
export type HeaderFact = { present: boolean; matchesBody: boolean | null };

/**
 * How the probe stored a client's capabilities: whole, in the stored form
 * `storeCapabilities` gives them (values under keys the specification does not
 * define reduced to their types), as the key list that
 * replaces capabilities over 8 KiB, or as the type of a value that was not an
 * object. `null` when the client sent none.
 */
export type CapabilitiesForm = "whole" | "key-list" | "type-only" | null;

/**
 * The Mcp-Session-Id header, reduced to whether it was sent and whether the
 * probe minted it. A value the probe did not mint is never kept (pilot spec,
 * section 6), so `foreign` is all that remains of it.
 */
export type SessionIdFact = "absent" | "minted" | "foreign";

export type AcceptPreference = "json" | "sse" | "both" | "neither";

/**
 * What the SDK's classifier said, without the message body or the error
 * message (both can carry client text). `edge` is the probe's own outcome for a
 * POST it answered before classifying it.
 *
 * `kind` and `era` answer different questions (ADR-0001, evidence 7). `kind` is
 * the route the classifier chose; `era`, present on modern routes only, is the
 * era of the version the envelope claims. A `_meta` naming 1999-01-01 is
 * `kind: "modern"` with `era: "legacy"`, which the SDK then answers -32022.
 */
export type Classification =
  | { kind: "legacy"; reason: InboundLegacyRouteReason }
  | {
      kind: "modern";
      messageKind: "request" | "notification";
      era: "legacy" | "modern";
    }
  | {
      kind: "reject";
      rung: InboundValidationRung;
      cell: string;
      code: number;
      httpStatus: number;
    }
  | {
      kind: "edge";
      why:
        | "origin-rejected"
        | "unsupported-media-type"
        | "too-large"
        | "unreadable-body"
        | "empty-body"
        | "invalid-json";
    };

/**
 * What the client got back. Several rejections happen after classification
 * (ADR-0001, evidence 7), so they appear here and never in `Classification`.
 */
export type ProbeReply = {
  status: number;
  errorCode: number | null;
  /** The protocol revision of a legacy InitializeResult; `null` for every other reply. */
  negotiatedRevision: StoredString;
};

/** Everything the probe knows about a request before the SDK answers it. */
export type ObservedRequest = {
  observationId: string;
  receivedAt: string;
  reporterLabel: string | null;
  httpMethod: string;
  accept: AcceptPreference;
  origin: "absent" | "accepted" | "rejected";
  headers: {
    protocolVersion: HeaderFact;
    method: HeaderFact;
    name: HeaderFact;
    sessionId: SessionIdFact;
  };
  /**
   * The encounter this request belongs to: the random part of the session id
   * the probe minted, either echoed by the client or minted on this request's
   * own legacy InitializeResult. `null` when there is neither.
   */
  encounterId: string | null;
  method: StoredString;
  protocolRevision: StoredString;
  era: "legacy" | "modern" | null;
  /** `null` when the client sent no clientInfo at all. */
  clientInfo: StoredClientInfo | null;
  /**
   * The stored form up to 8 KiB (see `storeCapabilities`); `null` when the
   * client sent none.
   */
  capabilities: unknown;
  /**
   * Which form `capabilities` holds. Kept apart from the value, because a
   * client can send capabilities that look like the probe's own key list or
   * type marker, and those are stored like any other capabilities.
   */
  capabilitiesStoredAs: CapabilitiesForm;
  /** `null` on a row the probe answered itself, which carries no declarations. */
  shapeId: string | null;
  classification: Classification;
};

/**
 * One stored row. It is written once, with the reply the client got, and
 * never updated. A tools/call row is written just before the tool answers,
 * when its reply is already settled; every other row after its reply.
 */
export type Observation = ObservedRequest & { reply: ProbeReply };
