import { canonicalJson } from "../canonical-json.ts";
import { DEFINED_CAPABILITY_KEYS, isObject } from "../normalise.ts";
import type { StoredString, TruncatedCapabilities } from "../observation.ts";
import {
  protocolRevision as revisionSchema,
  type ReportCapabilities,
  type ReportShape,
} from "../report/schema.ts";
import type { Encounter } from "./encounters.ts";
import { KNOWN_CLIENT_NAMES, KNOWN_EXTENSION_IDS } from "./known-names.ts";

/**
 * What the report may say about each client: the rules for free text in the
 * pilot spec, sections 5 and 6. A client name or a capability key is published
 * only if it is on an allowlist or at least two distinct reporter labels sent
 * it, over every encounter in the report.
 */

/** The fields a shape id is computed over. */
export type PublishedFields = Pick<
  ReportShape,
  "clientInfo_version" | "protocol_revision" | "era" | "capabilities"
> &
  (
    | { clientInfo_name: null; clientInfo_suppressed: true; clientInfo_title: null }
    | {
        clientInfo_name: string | null;
        clientInfo_suppressed: false;
        clientInfo_title: ReportShape["clientInfo_title"];
      }
  );

export type Publication = {
  fields: PublishedFields;
  /** The capability keys this encounter sent that the report withholds. */
  withheld: string[];
};

/**
 * How one encounter is published, or `null` when its declarations break the
 * MCP schema in a way the report cannot hold, such as a revision that is not a
 * date. Such a value is free text too, and one bad request must not stop a
 * report.
 */
export type Publisher = (encounter: Encounter) => Publication | null;

export function publisherFor(encounters: readonly Encounter[]): Publisher {
  const names = new LabelCounts();
  const keys = new LabelCounts();
  for (const { opening } of encounters) {
    if (typeof opening.clientInfo?.name === "string") {
      names.add(opening.clientInfo.name, opening.reporterLabel);
    }
    for (const key of capabilityKeysOf(opening)) keys.add(key.id, opening.reporterLabel);
  }
  const mayPublishName = (name: string) =>
    KNOWN_CLIENT_NAMES.has(withoutProxySuffix(name)) || names.corroborated(name);
  const mayPublishKey = (key: CapabilityKey) =>
    key.under === null
      ? !UNPUBLISHABLE_KEYS.has(key.name) && keys.corroborated(key.id)
      : KNOWN_EXTENSION_IDS.has(key.name) || keys.corroborated(key.id);

  return ({ opening }) => {
    const { clientInfo, era, protocolRevision } = opening;
    const name = clientInfo?.name ?? null;
    const version = publishable(clientInfo?.version ?? null);
    const title = publishable(clientInfo?.title ?? null);
    if (
      era === null ||
      typeof protocolRevision !== "string" ||
      !revisionSchema.safeParse(protocolRevision).success ||
      publishable(name) === undefined ||
      version === undefined ||
      title === undefined ||
      !hasValidCapabilities(opening)
    ) {
      return null;
    }

    const sentKeys = capabilityKeysOf(opening);
    const published = new Set(sentKeys.filter(mayPublishKey).map((key) => key.id));
    const shared = {
      clientInfo_version: version,
      protocol_revision: protocolRevision,
      era,
      capabilities: publishedCapabilities(opening, published),
    };
    const withheld = sentKeys.filter((key) => !published.has(key.id)).map((key) => key.id);
    if (name === null) {
      // A title with no name is free text with nothing to vouch for it.
      const absent = { clientInfo_name: null, clientInfo_suppressed: false } as const;
      return { fields: { ...absent, clientInfo_title: null, ...shared }, withheld };
    }
    // A name too long to store is only a marker, and two of them can stand for
    // different names, so labels cannot corroborate it.
    if (typeof name !== "string" || !mayPublishName(name)) {
      const suppressed = { clientInfo_name: null, clientInfo_suppressed: true } as const;
      return { fields: { ...suppressed, clientInfo_title: null, ...shared }, withheld };
    }
    return {
      fields: {
        clientInfo_name: name,
        clientInfo_suppressed: false,
        clientInfo_title: title,
        ...shared,
      },
      withheld,
    };
  };
}

/** The distinct reporter labels that sent each value. An encounter with no label vouches for nothing. */
class LabelCounts {
  readonly #labels = new Map<string, Set<string>>();

  add(value: string, label: string | null): void {
    if (label === null) return;
    const labels = this.#labels.get(value);
    if (labels === undefined) this.#labels.set(value, new Set([label]));
    else labels.add(label);
  }

  corroborated(value: string): boolean {
    return (this.#labels.get(value)?.size ?? 0) >= 2;
  }
}

/**
 * A client's name without the ` (via mcp-remote <version>)` that mcp-remote
 * appends (pilot spec, section 5). Only short numbers can stand in for the
 * version, so the suffix cannot carry other text, or a phone number, past the
 * allowlist.
 */
const withoutProxySuffix = (name: string) =>
  name.replace(/ \(via mcp-remote \d{1,4}\.\d{1,4}\.\d{1,4}(?:-\d{1,4})?\)$/, "");

/** A stored string as the report holds it; `undefined` for a value that was not a string. */
function publishable(value: StoredString): string | null | { _truncated: true } | undefined {
  return typeof value === "object" && value !== null && "_type" in value ? undefined : value;
}

/**
 * A capability key the client chose freely: one directly under `extensions` or
 * `experimental`, or (`under: null`) a top-level key the specification does not
 * define. Keys nested deeper are never published, so they are not listed.
 */
type CapabilityKey = { id: string; under: "extensions" | "experimental" | null; name: string };

const keyOf = (under: CapabilityKey["under"], name: string): CapabilityKey => ({
  // The same name in two places is two keys.
  id: JSON.stringify([under, name]),
  under,
  name,
});

/**
 * Top-level keys the report cannot hold: `_truncated` marks a key list there,
 * and JavaScript reads `__proto__` as an object's prototype.
 */
const UNPUBLISHABLE_KEYS: ReadonlySet<string> = new Set(["_truncated", "__proto__"]);

const isFreeFormRecord = (key: string) => key === "extensions" || key === "experimental";

type StoredCapabilities = Pick<Encounter["opening"], "capabilities" | "capabilitiesStoredAs">;

function capabilityKeysOf(stored: StoredCapabilities): CapabilityKey[] {
  if (stored.capabilitiesStoredAs === "key-list") {
    return keyListOf(stored)
      .keys.filter((key) => !DEFINED_CAPABILITY_KEYS.has(key) && !isFreeFormRecord(key))
      .map((key) => keyOf(null, key));
  }
  if (stored.capabilitiesStoredAs !== "whole") return [];
  return Object.entries(stored.capabilities as Record<string, unknown>).flatMap(([key, value]) => {
    if (DEFINED_CAPABILITY_KEYS.has(key)) return [];
    if (!isFreeFormRecord(key)) return [keyOf(null, key)];
    return isObject(value)
      ? Object.keys(value).map((name) => keyOf(key as "extensions" | "experimental", name))
      : [];
  });
}

const keyListOf = (stored: StoredCapabilities) => stored.capabilities as TruncatedCapabilities;

/**
 * Far deeper than any capability the MCP specification defines. A few thousand
 * levels fit in 8 KiB, and indenting them makes megabytes, so one request
 * could make a report too large to write.
 */
const MAX_CAPABILITY_DEPTH = 16;

/** Walks level by level, not by recursion, so depth cannot overflow the call stack. */
function isWithinDepth(value: object): boolean {
  let level: object[] = [value];
  for (let depth = 1; level.length > 0; depth += 1) {
    if (depth > MAX_CAPABILITY_DEPTH) return false;
    level = level
      .flatMap((parent) => Object.values(parent) as unknown[])
      .filter((child): child is object => typeof child === "object" && child !== null);
  }
  return true;
}

/** The MCP schema makes capabilities, and each capability it defines, an object. */
function hasValidCapabilities(stored: StoredCapabilities): boolean {
  if (stored.capabilitiesStoredAs === "type-only") return false;
  if (stored.capabilitiesStoredAs !== "whole") return true;
  return Object.entries(stored.capabilities as Record<string, unknown>).every(
    ([key, value]) =>
      !DEFINED_CAPABILITY_KEYS.has(key) || (isObject(value) && isWithinDepth(value)),
  );
}

/** The capabilities with only the keys in `published`, sorted, so declaration order never makes a new shape. */
function publishedCapabilities(
  stored: StoredCapabilities,
  published: ReadonlySet<string>,
): ReportCapabilities {
  const keepsKey = (key: string) =>
    DEFINED_CAPABILITY_KEYS.has(key) || isFreeFormRecord(key) || published.has(keyOf(null, key).id);
  if (stored.capabilitiesStoredAs === null) return null;
  if (stored.capabilitiesStoredAs === "key-list") {
    const list = keyListOf(stored);
    const keys = list.keys.filter(keepsKey).toSorted();
    return {
      _truncated: true,
      keys,
      keys_complete: list.keys_complete && keys.length === list.keys.length,
    };
  }
  const sentKeys = capabilityKeysOf(stored);
  return Object.fromEntries(
    Object.entries(stored.capabilities as Record<string, unknown>)
      .filter(([key]) => keepsKey(key))
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, value]) => {
        // Canonical JSON sorts the keys below too, as the shape id does, so one
        // shape has one form whichever encounter comes first.
        if (DEFINED_CAPABILITY_KEYS.has(key)) return [key, JSON.parse(canonicalJson(value))];
        const names = sentKeys
          .filter(({ id, under }) => under === key && published.has(id))
          .map(({ name }) => name);
        return [key, { key_paths: names.toSorted().map((name) => [name]) }];
      }),
  ) as ReportCapabilities;
}
