import { canonicalId } from "../canonical-json.ts";
import type { AcceptPreference, Observation } from "../observation.ts";
import {
  METHOD_NAMES,
  observationReport,
  type MethodName,
  type ObservationReport,
  type ReportMethods,
  type ReportShape,
  type ReportTransport,
} from "../report/schema.ts";
import { encountersOf, fallbackDetector, type Encounter } from "./encounters.ts";
import { PublicError } from "./public-error.ts";
import { publisherFor, type PublishedFields } from "./publication.ts";

export type ReportContext = {
  /** When the report is built, as an ISO 8601 UTC timestamp. */
  generatedAt: string;
  /** The UTC days the rows were read for. The rows are not filtered by it. */
  window: ObservationReport["observation_window"];
  /** The commit of this repository the report is built from. */
  commit: string;
  /** Where the rows came from, such as the deployed probe. */
  environment: string;
};

type Group = {
  shapeId: string;
  fields: PublishedFields;
  encounters: Encounter[];
  withheld: Set<string>;
};

/**
 * Turns stored rows into an observation report. The same rows give the same
 * report in whatever order they are read. Throws when the result does not
 * match the report's schema.
 */
export async function buildReport(
  rows: readonly Observation[],
  context: ReportContext,
): Promise<ObservationReport> {
  const encounters = encountersOf(rows);
  const publish = publisherFor(encounters);
  const groups = new Map<string, Group>();
  for (const encounter of encounters) {
    const publication = publish(encounter);
    if (publication === null) continue;
    const shapeId = await canonicalId(publication.fields);
    let group = groups.get(shapeId);
    if (group === undefined) {
      group = { shapeId, fields: publication.fields, encounters: [], withheld: new Set() };
      groups.set(shapeId, group);
    }
    group.encounters.push(encounter);
    for (const key of publication.withheld) group.withheld.add(key);
  }

  const ordered = [...groups.values()].toSorted(byText((group) => group.shapeId));
  const fellBack = fallbackDetector(rows);
  return validated({
    report_version: 1,
    generated_at: context.generatedAt,
    observation_window: context.window,
    producer: {
      name: "canimcp-probe",
      url: "https://github.com/schalkneethling/canimcp-probe",
      commit: context.commit,
      environment: context.environment,
    },
    data_statement: {
      personal_data_stored: "pseudonymous reporter labels only",
      details: "docs/pilot-spec.md, section 6: privacy and retention",
    },
    licence: "CC-BY-4.0",
    shapes: ordered.map((group) => shapeOf(group, fellBack)),
    clients: clientsOf(ordered),
  });
}

/**
 * The report, once it matches the schema. The error names where it does not,
 * and nothing a client sent, because the export runs in a public log. The
 * first three steps of a path are the report's own: `shapes`, an index and a
 * field name.
 */
function validated(report: ObservationReport): ObservationReport {
  const result = observationReport.safeParse(report);
  if (result.success) return report;
  const places = new Set(result.error.issues.map(({ path }) => path.slice(0, 3).join(".")));
  throw new PublicError(`The report does not match its schema at ${[...places].join(", ")}`);
}

function shapeOf(group: Group, fellBack: (encounter: Encounter) => boolean): ReportShape {
  const { encounters, fields } = group;
  const rows = encounters.flatMap((encounter) => encounter.rows);
  const days = [...new Set(rows.map((row) => row.receivedAt.slice(0, 10)))].toSorted();
  return {
    shape_id: group.shapeId,
    ...fields,
    withheld_key_paths: group.withheld.size,
    methods: methodsOf(encounters),
    transport: transportOf(encounters),
    fellBackFromModern: encounters.some(fellBack) || "unknown",
    encounters: encounters.length,
    requests: rows.length,
    reporters: labelsOf(encounters).size,
    anonymous_encounters: encounters.filter(({ opening }) => opening.reporterLabel === null).length,
    days_seen: days.length,
    first_seen: days[0]!,
    last_seen: days.at(-1)!,
  };
}

/** One entry for each published name, over every shape that has it. */
function clientsOf(groups: readonly Group[]): ObservationReport["clients"] {
  const names = new Map<string, Group[]>();
  for (const group of groups) {
    const name = group.fields.clientInfo_name;
    if (name === null) continue;
    const shapes = names.get(name);
    if (shapes === undefined) names.set(name, [group]);
    else shapes.push(group);
  }
  return [...names].toSorted(byText(([name]) => name)).map(([name, shapes]) => ({
    clientInfo_name: name,
    reporters: labelsOf(shapes.flatMap(({ encounters }) => encounters)).size,
    shape_ids: shapes.map(({ shapeId }) => shapeId),
  }));
}

/** An encounter has its opening row's label, so one session never counts as two reporters. */
const labelsOf = (encounters: readonly Encounter[]) =>
  new Set(encounters.flatMap(({ opening }) => opening.reporterLabel ?? []));

/**
 * A call counts for a reporter only when its own label is the one that opened
 * the session, so calls sent under one label in another label's session never
 * count as a second reporter. A request the classifier refused counts for no
 * method: it can be a modern request that carries a legacy session's id, which
 * says nothing about what the legacy client calls.
 */
function methodsOf(encounters: readonly Encounter[]): ReportMethods {
  const calls = encounters.flatMap(({ opening, rows }) =>
    rows
      .filter(({ method, classification }) => method !== null && isRouted(classification))
      .map((row) => ({
        name: methodNameOf(row.method),
        label: row.reporterLabel === opening.reporterLabel ? row.reporterLabel : null,
      })),
  );
  const methods: ReportMethods = {};
  // In the schema's order, so the same counts always give the same bytes.
  for (const name of METHOD_NAMES) {
    const matching = calls.filter((call) => call.name === name);
    if (matching.length === 0) continue;
    methods[name] = {
      requests: matching.length,
      reporters: new Set(matching.flatMap(({ label }) => label ?? [])).size,
    };
  }
  return methods;
}

const isRouted = ({ kind }: Observation["classification"]) =>
  kind === "legacy" || kind === "modern";

const methodNameOf = (method: Observation["method"]): MethodName =>
  METHOD_NAMES.find((name) => name === method) ?? "other";

const ACCEPTS = {
  both: "json_and_sse",
  json: "json_only",
  sse: "sse_only",
  neither: "neither",
} as const satisfies Record<AcceptPreference, string>;

function transportOf(encounters: readonly Encounter[]): ReportTransport {
  // Only a session whose id the probe issued can be echoed, and only an echoed
  // id ties another request to its session, so the session facts count no
  // other encounter.
  const issued = encounters.filter(
    ({ kind, opening }) => kind === "session" && opening.encounterId !== null,
  );
  const wasEchoed = ({ rows }: Encounter) => rows.length > 1;
  const echoed = issued.filter(wasEchoed);
  const someRow = (matches: (row: Observation) => boolean) => (encounter: Encounter) =>
    encounter.rows.some(matches);
  return {
    revision_conveyed_by: tally(
      encounters.flatMap((encounter) => [
        encounter.kind === "session" ? ("initialize" as const) : ("request_meta" as const),
        ...(encounter.rows.some((row) => row.headers.protocolVersion.present)
          ? (["protocol_version_header"] as const)
          : []),
      ]),
    ),
    session_id_echoed: tallyFact(issued, wasEchoed),
    initialized_notification_sent: tallyFact(
      echoed,
      someRow((row) => row.method === "notifications/initialized"),
    ),
    get_stream_attempted: tallyFact(
      echoed,
      someRow((row) => row.httpMethod === "GET"),
    ),
    delete_sent: tallyFact(
      echoed,
      someRow((row) => row.httpMethod === "DELETE"),
    ),
    accepts: tally(encounters.map(({ opening }) => ACCEPTS[opening.accept])),
    origin_header_present: tallyFact(encounters, ({ opening }) => opening.origin !== "absent"),
  };
}

const tallyFact = (encounters: readonly Encounter[], fact: (encounter: Encounter) => boolean) =>
  tally(encounters.map((encounter) => (fact(encounter) ? "true" : "false")));

/** How often each value occurs, with the values sorted, so row order never shows. */
function tally<Value extends string>(values: readonly Value[]): Partial<Record<Value, number>> {
  const counts: Partial<Record<Value, number>> = {};
  for (const value of values.toSorted()) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

/** Compares by UTF-16 code unit, which does not depend on the machine's locale. No two texts are equal here. */
const byText =
  <Item>(textOf: (item: Item) => string) =>
  (left: Item, right: Item) =>
    textOf(left) < textOf(right) ? -1 : 1;
