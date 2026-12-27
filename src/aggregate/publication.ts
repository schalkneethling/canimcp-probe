import { canonicalJson } from "../canonical-json.ts";
import { DEFINED_CAPABILITY_KEYS, isObject } from "../normalise.ts";
import type { StoredString, TruncatedCapabilities } from "../observation.ts";
import {
  protocolRevision as revisionSchema,
  type ReportCapabilities,
  type ReportShape,
} from "../report/schema.ts";
import type { Encounter } from "./encounters.ts";
import {
  KNOWN_CLIENT_NAMES,
  KNOWN_EXTENSION_IDS,
  SPECIFIED_NESTED_KEYS,
  type SpecifiedKeys,
} from "./known-names.ts";

/**
 * What the report may say about each client: the rules for free text in the
 * pilot spec, sections 5 and 6. A client name, a title, a version or a
 * capability key is published only if at least two distinct reporter labels sent
 * it, over every encounter in the report, or if it needs no second label: a name
 * or key on an allowlist, or a version that is short and plain. No string or
 * number inside capabilities is ever published.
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
  const titles = new LabelCounts();
  const versions = new LabelCounts();
  const keys = new LabelCounts();
  const paths = new PathIds();
  for (const { opening } of encounters) {
    const label = opening.reporterLabel;
    if (label === null) continue; // It vouches for nothing.
    names.add(opening.clientInfo?.name, label);
    titles.add(opening.clientInfo?.title, label);
    versions.add(opening.clientInfo?.version, label);
    for (const key of capabilityKeysOf(opening)) keys.add(key.id, label);
    for (const [key, value] of definedCapabilitiesOf(opening)) {
      if (!isObject(value) || !isWithinDepth(value)) continue;
      for (const id of nestedKeyIds(value, key, paths)) keys.add(id, label);
    }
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
    const version = publishable(
      clientInfo?.version ?? null,
      (sent) => PLAIN_VERSION.test(sent) || versions.corroborated(sent),
    );
    const title = publishable(clientInfo?.title ?? null, (sent) => titles.corroborated(sent));
    if (
      era === null ||
      typeof protocolRevision !== "string" ||
      !revisionSchema.safeParse(protocolRevision).success ||
      (isObject(name) && "_type" in name) ||
      version === undefined ||
      title === undefined ||
      !hasValidCapabilities(opening)
    ) {
      return null;
    }

    const sentKeys = capabilityKeysOf(opening);
    const published = new Set(sentKeys.filter(mayPublishKey).map((key) => key.id));
    const withheld = sentKeys.filter((key) => !published.has(key.id)).map((key) => key.id);
    const publishDefined = (key: string, value: unknown) =>
      publishedValue(value, key, SPECIFIED_NESTED_KEYS[key], {
        paths,
        corroborated: (id) => keys.corroborated(id),
        withhold: (id) => withheld.push(id),
      });
    const shared = {
      clientInfo_version: version,
      protocol_revision: protocolRevision,
      era,
      capabilities: publishedCapabilities(opening, published, publishDefined),
    };
    if (name === null) {
      // A title with no name is free text with nothing to vouch for it.
      const absent = { clientInfo_name: null, clientInfo_suppressed: false } as const;
      const unvouched = title === null ? null : ({ _withheld: true } as const);
      return { fields: { ...absent, clientInfo_title: unvouched, ...shared }, withheld };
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

/** The distinct reporter labels that sent each value. */
class LabelCounts {
  readonly #labels = new Map<string, Set<string>>();

  /** A value that is not a string is absent, or a marker that can stand for many values. */
  add(value: StoredString | undefined, label: string): void {
    if (typeof value !== "string") return;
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
 * appends (pilot spec, section 5). Only numbers can stand in for the version,
 * so the suffix cannot carry other text past the allowlist. It can carry digits,
 * as a plain version can.
 */
const withoutProxySuffix = (name: string) =>
  name.replace(/ \(via mcp-remote \d{1,4}\.\d{1,4}\.\d{1,4}(?:-\d{1,4})?\)$/, "");

/**
 * A version one label may publish on its own (question 18's reply in
 * blues/canimcp#32): too short and too plain to carry much else.
 */
const PLAIN_VERSION = /^[A-Za-z0-9.+_-]{0,64}$/;

/** A stored title or version as the report holds it; `undefined` for a value that was not a string. */
function publishable(
  value: StoredString,
  mayPublish: (sent: string) => boolean,
): ReportShape["clientInfo_version"] | undefined {
  if (typeof value === "string") return mayPublish(value) ? value : { _withheld: true };
  return value !== null && "_type" in value ? undefined : value;
}

/**
 * A capability key the client chose freely: one directly under `extensions` or
 * `experimental`, or (`under: null`) a top-level key the specification does not
 * define. Keys nested deeper than these are never published, so they are not
 * listed. The keys nested under a defined capability are found by `nestedKeyIds`.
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

/** The capabilities the specification defines with a fixed shape, when they were stored whole. */
const definedCapabilitiesOf = (stored: StoredCapabilities): [key: string, value: unknown][] =>
  stored.capabilitiesStoredAs === "whole"
    ? Object.entries(stored.capabilities as Record<string, unknown>).filter(([key]) =>
        DEFINED_CAPABILITY_KEYS.has(key),
      )
    : [];

/**
 * A short id for each path below a defined capability, so the same key in two
 * places is two keys. A path written out in full would be up to 16 keys of 200
 * characters, repeated for each key at its end: megabytes from one 8 KiB request.
 */
class PathIds {
  readonly #ids = new Map<string, string>();

  /** `parent` is a capability's name or another path's id. A `null` step is any item of a list. */
  below(parent: string, step: string | null): string {
    const path = JSON.stringify([parent, step]);
    let id = this.#ids.get(path);
    if (id === undefined) this.#ids.set(path, (id = `#${this.#ids.size}`));
    return id;
  }
}

/** The id of every key below `value`. Its depth is checked first, so the recursion is bounded. */
function* nestedKeyIds(value: unknown, parent: string, paths: PathIds): Generator<string> {
  if (isLongStringMarker(value)) return;
  if (Array.isArray(value)) {
    for (const item of value) yield* nestedKeyIds(item, paths.below(parent, null), paths);
  } else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      const id = paths.below(parent, key);
      yield id;
      yield* nestedKeyIds(child, id, paths);
    }
  }
}

type NestedKeyRules = {
  paths: PathIds;
  corroborated: (id: string) => boolean;
  withhold: (id: string) => void;
};

/**
 * A value under a defined capability, with only the keys the specification names
 * there or two labels sent there. A withheld key takes everything below it along
 * and is reported once. The object it was in gets `_withheld: true`, because an
 * object the client sent empty means something: canimcp reads an empty
 * `elicitation` as form support. A client's own `_withheld` key is never published.
 */
function publishedValue(
  value: unknown,
  parent: string,
  specified: SpecifiedKeys | undefined,
  rules: NestedKeyRules,
): unknown {
  if (Array.isArray(value)) {
    const items = rules.paths.below(parent, null);
    return value.map((item) => publishedValue(item, items, undefined, rules));
  }
  if (isLongStringMarker(value)) return "string";
  if (!isObject(value)) return publishedLeaf(value);
  let isPartial = false;
  const published = Object.entries(value).flatMap(([key, child]): [string, unknown][] => {
    const id = rules.paths.below(parent, key);
    const named =
      specified !== undefined && Object.hasOwn(specified, key) ? specified[key] : undefined;
    if (named === undefined && (key === "_withheld" || !rules.corroborated(id))) {
      rules.withhold(id);
      isPartial = true;
      return [];
    }
    return [[key, publishedValue(child, id, named, rules)]];
  });
  return Object.fromEntries(isPartial ? [...published, ["_withheld", true]] : published);
}

/**
 * What a row from before issue #38 holds, until the purge, for a string over 200
 * characters. It is not an object the client sent. A client that does send this
 * exact object is read as if it had sent a string.
 */
const isLongStringMarker = (value: unknown): boolean =>
  isObject(value) && value["_truncated"] === true && Object.keys(value).length === 1;

/**
 * The probe stores a string or number under a defined capability as its type
 * name. Rows from before issue #38 hold the value itself until the purge, so it
 * is reduced here too.
 */
function publishedLeaf(leaf: unknown): unknown {
  if (typeof leaf === "number") return "number";
  if (typeof leaf === "string") return leaf === "number" ? leaf : "string";
  return leaf;
}

/** The MCP schema makes capabilities, and each capability it defines, an object. */
function hasValidCapabilities(stored: StoredCapabilities): boolean {
  if (stored.capabilitiesStoredAs === "type-only") return false;
  if (stored.capabilitiesStoredAs !== "whole") return true;
  return definedCapabilitiesOf(stored).every(
    ([, value]) => isObject(value) && !isLongStringMarker(value) && isWithinDepth(value),
  );
}

/** The capabilities with only the keys in `published`, sorted, so declaration order never makes a new shape. */
function publishedCapabilities(
  stored: StoredCapabilities,
  published: ReadonlySet<string>,
  publishDefined: (key: string, value: unknown) => unknown,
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
        if (DEFINED_CAPABILITY_KEYS.has(key)) {
          return [key, JSON.parse(canonicalJson(publishDefined(key, value)))];
        }
        const names = sentKeys
          .filter(({ id, under }) => under === key && published.has(id))
          .map(({ name }) => name);
        return [key, { key_paths: names.toSorted().map((name) => [name]) }];
      }),
  ) as ReportCapabilities;
}
