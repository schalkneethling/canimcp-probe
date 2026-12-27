import * as z from "zod";
import { characterLength, STRING_MAX_CHARACTERS } from "../text-cap.ts";

/**
 * The observation report, version 1, defined once. The TypeScript types, the
 * probe's own validation and the JSON Schema that canimcp reads
 * (schema/observation-report.v1.json) all come from here. After a change, run
 * `vp run schema:write` to write the JSON Schema again.
 *
 * An `id` in `.meta()` names a definition in the JSON Schema. The descriptions
 * are published with it, and they carry the privacy rules.
 */

/** Where the schema is served, and its `$id`. */
export const REPORT_SCHEMA_URL =
  "https://canimcp-probe.browser-compat.dev/schema/observation-report/v1.json";

/**
 * A string a client sent. Zod's own `max` counts UTF-16 units, but the stored
 * cap and JSON Schema's `maxLength` count code points, so the check is a
 * refinement and `maxLength` is written into the JSON Schema by hand.
 */
const text = z
  .string()
  .refine((value) => characterLength(value) <= STRING_MAX_CHARACTERS)
  .meta({
    id: "text",
    description: "A string as the client sent it, up to 200 characters. It can be empty.",
    maxLength: STRING_MAX_CHARACTERS,
  });

const truncatedString = z.strictObject({ _truncated: z.literal(true) }).meta({
  id: "truncatedString",
  description: "Stands in for a string longer than 200 characters.",
});

const withheldString = z.strictObject({ _withheld: z.literal(true) }).meta({
  id: "withheldString",
  description:
    "Stands in for a string the client sent that is not published, because fewer than two distinct reporter labels sent it. Two such strings can differ.",
});

const cappedString = z.union([z.null(), text, truncatedString, withheldString]).meta({
  id: "cappedString",
  description: "null when the client did not send the string.",
});

const date = z.iso.date().meta({ id: "date", description: "A UTC day." });
const count = z.int().min(0);
const positiveCount = z.int().min(1);

const distributionOf = <const Value extends string>(...values: Value[]) =>
  z.strictObject(
    Object.fromEntries(values.map((value) => [value, positiveCount.optional()])) as Record<
      Value,
      z.ZodOptional<typeof positiveCount>
    >,
  );

const booleanDistribution = distributionOf("true", "false").meta({
  id: "booleanDistribution",
  description:
    "How many encounters had each value, counting only encounters where the fact applies; empty when it applies to no encounter. Never a single majority value.",
});

const keyPaths = z.strictObject({ key_paths: z.array(z.array(text).length(1)) }).meta({
  id: "keyPaths",
  description:
    "Stands in for a capability value that is not published. Under extensions and experimental, key_paths lists the keys directly below, such as an extension id, each as a list of one key name. Under any other key it is empty. Anything nested deeper is never published, and neither are the values. A key is listed only if it is a known extension id or at least two distinct reporter labels sent it; withheld_key_paths counts the rest.",
});

const truncatedCapabilities = z
  .strictObject({
    _truncated: z.literal(true),
    keys: z.array(text),
    keys_complete: z.boolean(),
  })
  .meta({
    id: "truncatedCapabilities",
    description:
      "Stands in for capabilities over 8 KiB in the form the probe stores them. keys lists top-level keys, sorted. keys_complete is false when any key was left out, because it was too long, did not fit or is withheld. It says nothing about the keys below extensions or experimental, which are not kept.",
  });

type ReducedValue =
  | boolean
  | null
  | "string"
  | "number"
  | ReducedValue[]
  | { [key: string]: ReducedValue };

const reducedValue: z.ZodType<ReducedValue> = z
  .lazy(() =>
    z.union([
      z.boolean(),
      z.null(),
      z.enum(["string", "number"]),
      z.array(reducedValue),
      z.record(z.string(), reducedValue),
    ]),
  )
  .meta({
    id: "reducedValue",
    description:
      'A value inside a capability the MCP specification defines. true, false and null are published as sent. A string or a number is replaced by the name of its type, "string" or "number".',
  });

const definedCapability = z.record(z.string(), reducedValue).optional();

const capabilities = z
  .union([
    z.null(),
    z
      .object({
        _truncated: z.never().optional(),
        roots: definedCapability,
        sampling: definedCapability,
        elicitation: definedCapability,
        tasks: definedCapability,
      })
      .catchall(keyPaths),
    truncatedCapabilities,
  ])
  .meta({
    id: "capabilities",
    description:
      "The declared capabilities. The top-level keys the MCP specification defines with a fixed shape (roots, sampling, elicitation, tasks) are published with their nesting, their keys sorted, and each string or number replaced by the name of its type. A key nested in them is published only if any published revision of the specification names it there, or at least two distinct reporter labels sent it there; otherwise it is left out with everything below it, the object it was in gets _withheld: true, and withheld_key_paths counts it. So an object without _withheld is published with every key the probe stored, and {} means the client sent it empty, apart from keys over 200 characters. experimental, extensions and any other key are published without their values, as key paths. A key the specification does not define is itself published only if at least two distinct reporter labels sent it. null when the client sent no capabilities.",
  });

/**
 * The client requests and notifications @modelcontextprotocol/core 2.3.1
 * defines, plus the tasks extension's requests, and `other`.
 */
export const METHOD_NAMES = [
  "initialize",
  "ping",
  "server/discover",
  "completion/complete",
  "logging/setLevel",
  "prompts/get",
  "prompts/list",
  "resources/list",
  "resources/templates/list",
  "resources/read",
  "resources/subscribe",
  "resources/unsubscribe",
  "subscriptions/listen",
  "tools/call",
  "tools/list",
  "notifications/cancelled",
  "notifications/progress",
  "notifications/initialized",
  "notifications/roots/list_changed",
  "tasks/get",
  "tasks/result",
  "tasks/list",
  "tasks/cancel",
  "other",
] as const;

const methods = z
  .partialRecord(
    z.enum(METHOD_NAMES),
    z.strictObject({ requests: positiveCount, reporters: count }),
  )
  .meta({
    id: "methods",
    description:
      "For each JSON-RPC method, how many requests carried it and how many distinct reporter labels sent it in an encounter they opened. A legacy call whose label differs from the one on its session's initialize, or that has a label when the initialize did not, is counted only in requests, so send the same label for a whole session. The per-method reporters count is what corroborates a feature derived from a method, because two labels that send the same shape need not call the same methods. The names are the client requests and notifications that @modelcontextprotocol/core 2.3.1 defines (ClientRequestSchema and ClientNotificationSchema), plus the tasks extension's requests. Any other method is counted under other, so a client cannot put free text in the report through a method name. A request with no single method, such as a GET or a batch, and a request the probe refused before routing it, are counted only in the shape's requests.",
  });

const transport = z
  .strictObject({
    revision_conveyed_by: distributionOf(
      "initialize",
      "request_meta",
      "protocol_version_header",
    ).describe(
      "How many encounters carried the protocol revision in each place. One encounter can use two, so the counts can add up to more than encounters.",
    ),
    session_id_echoed: booleanDistribution.describe(
      "Legacy sessions only: true when a later request sent back the session id the probe issued, false when no request did, whether or not the client sent others.",
    ),
    initialized_notification_sent: booleanDistribution.describe(
      "Counted only for sessions whose id was echoed, because no other request can be tied to its session.",
    ),
    get_stream_attempted: booleanDistribution.describe(
      "Counted only for sessions whose id was echoed. true when the client sent a GET in the session.",
    ),
    delete_sent: booleanDistribution.describe(
      "Counted only for sessions whose id was echoed. true when the client sent a DELETE in the session.",
    ),
    accepts: distributionOf("json_and_sse", "json_only", "sse_only", "neither").describe(
      "The Accept header of the request that opened the encounter, reduced to a preference. An absent header counts as neither.",
    ),
    origin_header_present: booleanDistribution.describe(
      "Whether the request that opened the encounter had an Origin header.",
    ),
  })
  .meta({
    id: "transport",
    description:
      "Transport facts for each encounter, as distributions. Each is a presence or match fact; no header value is published.",
  });

const shapeId = z
  .string()
  .regex(/^[0-9a-f]{16}$/)
  .meta({
    id: "shapeId",
    description:
      "First 16 hex characters of the SHA-256 of the shape's published fields as canonical JSON: every field from clientInfo_name to capabilities. A suppressed name is null there, so the id never hashes it.",
  });

/** An MCP protocol revision is a date. A client can send anything there, so nothing else is published. */
export const protocolRevision = z.iso
  .date()
  .describe("The protocol revision the client declared, which is a date.");

const shapeFields = {
  clientInfo_version: cappedString.describe(
    "Published when it has 64 characters or fewer and uses only ASCII letters, digits and . + _ -, or when at least two distinct reporter labels sent it, whether or not the name is suppressed. Otherwise it is withheld, and one shape can then cover several versions. null when the client sent no version.",
  ),
  protocol_revision: protocolRevision,
  era: z.enum(["legacy", "modern"]),
  capabilities,
  withheld_key_paths: count.describe(
    "How many distinct capability keys this shape's encounters sent that the report withholds, because no rule publishes them: each was sent by fewer than two distinct reporter labels, and is neither a known extension id nor a key the MCP specification names in that place. A top-level key named _truncated or __proto__ is always withheld. A key below a withheld key is not counted again. Above 0, the published keys are a partial list. It covers only keys the probe stored: not a key over 200 characters, and not a key below extensions or experimental when the capabilities are a truncated key list. Not part of the shape id.",
  ),
  methods,
  transport,
  fellBackFromModern: z
    .union([z.literal(true), z.literal("unknown")])
    .describe(
      "true when a rejected modern request was followed within 60 seconds by an initialize from the same reporter label; otherwise unknown, never false.",
    ),
  encounters: positiveCount.describe("A legacy session, or one modern request."),
  requests: positiveCount.describe("Every HTTP request in those encounters."),
  reporters: count.describe("Distinct reporter labels."),
  anonymous_encounters: count.describe("Encounters with no reporter label."),
  days_seen: positiveCount.describe("Distinct UTC days with at least one of those requests."),
  first_seen: date,
  last_seen: date,
};

/**
 * A union on `clientInfo_suppressed` rather than a refinement, because a
 * refinement leaves no trace in the JSON Schema, and canimcp has to be able to
 * reject a suppressed shape that still has its title.
 */
const shape = z
  .discriminatedUnion("clientInfo_suppressed", [
    z.strictObject({
      shape_id: shapeId,
      clientInfo_name: z.null(),
      clientInfo_suppressed: z.literal(true),
      clientInfo_title: z.null(),
      ...shapeFields,
    }),
    z.strictObject({
      shape_id: shapeId,
      clientInfo_name: text.nullable().describe("null when the client sent no name."),
      clientInfo_suppressed: z.literal(false),
      clientInfo_title: cappedString.describe(
        "Published only if at least two distinct reporter labels sent it, even for a known client, and only with a name. null when the client sent no title, and in a suppressed shape.",
      ),
      ...shapeFields,
    }),
  ])
  .meta({
    id: "shape",
    description:
      "What one client version declared at one protocol revision. clientInfo_suppressed is true when a name was sent but is withheld, because it is not on the known-client allowlist and fewer than two distinct reporter labels sent it. A suppressed shape withholds its title too, because a title can repeat the name.",
  });

const clientSummary = z
  .strictObject({
    clientInfo_name: text,
    reporters: count,
    // Zod has no check for unique items, so this is a refinement, as in text.
    shape_ids: z
      .array(shapeId)
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length)
      .meta({ uniqueItems: true }),
  })
  .meta({ id: "clientSummary" });

export const observationReport = z
  .strictObject({
    report_version: z.literal(1),
    generated_at: z.iso.datetime(),
    observation_window: z.strictObject({ from: date, to: date }),
    producer: z.strictObject({
      name: z.literal("canimcp-probe"),
      url: z.url(),
      commit: z.string().regex(/^[0-9a-f]{7,40}$/),
      environment: z.string().min(1).max(STRING_MAX_CHARACTERS),
    }),
    data_statement: z.strictObject({
      personal_data_stored: z.literal("pseudonymous reporter labels only"),
      details: z.string().min(1).max(STRING_MAX_CHARACTERS),
    }),
    licence: z.literal("CC-BY-4.0"),
    shapes: z.array(shape),
    clients: z
      .array(clientSummary)
      .describe(
        "One entry per published clientInfo name, across all of its versions. Its reporters count is client-wide and does not say which reporter sent which capability, so it cannot corroborate a single capability. It can only rule corroboration out: reporters 1 means every version came from one label.",
      ),
  })
  .meta({
    title: "canimcp-probe observation report, version 1",
    description:
      "One report covers one observation window and lists one entry per published shape. It holds no canimcp feature ids: mapping protocol facts to features is canimcp's ingest step.",
  });

export type ObservationReport = z.infer<typeof observationReport>;
export type ReportShape = ObservationReport["shapes"][number];
export type ReportCapabilities = ReportShape["capabilities"];
export type ReportTransport = ReportShape["transport"];
export type ReportMethods = ReportShape["methods"];
export type MethodName = (typeof METHOD_NAMES)[number];

/** The text of schema/observation-report.v1.json, and of the copy the probe serves. */
export function reportSchemaText(): string {
  const { $schema, ...schema } = z.toJSONSchema(observationReport, { target: "draft-07" });
  return `${JSON.stringify({ $schema, $id: REPORT_SCHEMA_URL, ...schema }, null, 2)}\n`;
}
