import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  observationReport,
  REPORT_SCHEMA_URL,
  reportSchemaText,
  type ObservationReport,
} from "../src/report/schema.ts";
import { COMMITTED_SCHEMA, compileCommittedSchema } from "./report-validator.ts";

const SERVED_SCHEMA = "public/schema/observation-report/v1.json";
const read = (path: string) => readFileSync(path, "utf8");
const sample = JSON.parse(read("docs/sample-observation-report.json")) as ObservationReport;
const validate = compileCommittedSchema();

describe("the committed schema", () => {
  it.each([COMMITTED_SCHEMA, SERVED_SCHEMA])("%s is what the Zod definition generates", (path) => {
    // Byte for byte. When this fails, run `vp run schema:write`.
    expect(read(path)).toBe(reportSchemaText());
  });

  it("is draft-07, with its own URL as its $id", () => {
    const schema = JSON.parse(read(SERVED_SCHEMA)) as Record<string, unknown>;
    expect(schema["$schema"]).toBe("http://json-schema.org/draft-07/schema#");
    expect(schema["$id"]).toBe(REPORT_SCHEMA_URL);
    // Assets under public/ are served at their path.
    expect(new URL(REPORT_SCHEMA_URL).pathname).toBe(SERVED_SCHEMA.replace("public", ""));
    expect(new URL(REPORT_SCHEMA_URL).host).toBe("canimcp-probe.browser-compat.dev");
  });

  it("carries the privacy rules in its descriptions", () => {
    type Described = { description?: string };
    const { definitions } = JSON.parse(read(COMMITTED_SCHEMA)) as {
      definitions: Record<
        string,
        Described & { oneOf?: { properties: Record<string, Described> }[] }
      >;
    };
    expect(definitions["shape"]?.description).toContain("withholds its title too");
    expect(definitions["keyPaths"]?.description).toContain("never published");
    expect(definitions["withheldString"]?.description).toContain("two distinct reporter labels");
    expect(definitions["capabilities"]?.description).toContain("published revision");
    expect(definitions["capabilities"]?.description).toContain("two distinct reporter labels");
    const [, named] = definitions["shape"]?.oneOf ?? [];
    expect(named?.properties["clientInfo_title"]?.description).toContain(
      "only if at least two distinct reporter labels sent it",
    );
    expect(named?.properties["clientInfo_version"]?.description).toContain(
      "64 characters or fewer",
    );
    expect(definitions["shapeId"]?.description).toContain("never hashes it");
  });

  it("never says that no personal data is stored", () => {
    expect(read(COMMITTED_SCHEMA)).toContain('"const": "pseudonymous reporter labels only"');
    expect(read(COMMITTED_SCHEMA)).not.toMatch(/\bnone\b/i);
  });
});

/**
 * Both validators have to agree: the probe uses Zod, canimcp uses Ajv. One
 * known difference is left out: Zod ignores a key named `__proto__`, which
 * the aggregation always withholds.
 */
const accepts = (report: unknown) => {
  const verdicts = [validate(report), observationReport.safeParse(report).success];
  expect(verdicts[0], JSON.stringify(validate.errors)).toBe(verdicts[1]);
  return verdicts[0];
};

/** A copy of the sample with fields of its first shape, a published one, replaced. */
const withShape = (fields: Record<string, unknown>) => ({
  ...sample,
  shapes: [{ ...sample.shapes[0], ...fields }],
});

describe("a report", () => {
  it("is accepted when it is the pilot spec's sample", () => {
    expect(accepts(sample)).toBe(true);
  });

  it.each([
    ["another report_version", { ...sample, report_version: 2 }],
    ["an unknown field", { ...sample, feature_ids: ["tools.list"] }],
    [
      "another data statement",
      {
        ...sample,
        data_statement: { ...sample.data_statement, personal_data_stored: "nothing" },
      },
    ],
    ["another licence", { ...sample, licence: "MIT" }],
    ["a date that does not exist", withShape({ first_seen: "2026-02-30" })],
    ["a string over 200 characters", withShape({ clientInfo_version: "x".repeat(201) })],
    ["a revision that is not a date", withShape({ protocol_revision: "acme-secret" })],
    ["a revision that is not a real date", withShape({ protocol_revision: "9999-99-99" })],
    [
      "a shape id listed twice for one client",
      {
        ...sample,
        clients: [{ ...sample.clients[0], shape_ids: ["ba3f10b93a1ca342", "ba3f10b93a1ca342"] }],
      },
    ],
    ["fellBackFromModern: false", withShape({ fellBackFromModern: false })],
    ["a shape id that is not 16 hex characters", withShape({ shape_id: "BA3F10B93A1CA342" })],
    ["a method outside the list", withShape({ methods: { acme: { requests: 1, reporters: 0 } } })],
    ["a method with no reporters count", withShape({ methods: { ping: { requests: 1 } } })],
    [
      "a distribution value outside the list",
      withShape({ transport: { ...sample.shapes[0]!.transport, accepts: { "text/plain": 1 } } }),
    ],
    ["an extension published as sent", withShape({ capabilities: { extensions: { acme: {} } } })],
    [
      "a key path deeper than one key",
      withShape({ capabilities: { extensions: { key_paths: [["acme", "secret"]] } } }),
    ],
    ["a string under a defined capability", withShape({ capabilities: { roots: { a: "acme" } } })],
    ["a number under a defined capability", withShape({ capabilities: { roots: { a: 1 } } })],
    [
      "a number in a list under a defined capability",
      withShape({ capabilities: { roots: { a: [1] } } }),
    ],
    ["an unknown capability published as sent", withShape({ capabilities: { acme: { a: 1 } } })],
    [
      "a key list that does not say whether it is complete",
      withShape({ capabilities: { _truncated: true, keys: [] } }),
    ],
    [
      "a key over 200 characters in a key list",
      withShape({
        capabilities: { _truncated: true, keys: ["k".repeat(201)], keys_complete: true },
      }),
    ],
    [
      "a suppressed shape with its title",
      withShape({
        clientInfo_suppressed: true,
        clientInfo_name: null,
        clientInfo_title: "Acme internal tool",
      }),
    ],
    [
      "a suppressed shape with its name",
      withShape({
        clientInfo_suppressed: true,
        clientInfo_name: "acme-internal",
        clientInfo_title: null,
      }),
    ],
  ])("is rejected with %s", (_what, report) => {
    expect(accepts(report)).toBe(false);
  });

  it.each([
    [
      "a suppressed shape without name and title",
      { clientInfo_suppressed: true, clientInfo_name: null, clientInfo_title: null },
    ],
    // 200 characters, but 400 UTF-16 units.
    ["200 emoji", { clientInfo_version: "🧭".repeat(200) }],
    ["an empty string", { clientInfo_version: "" }],
    ["the truncation marker", { clientInfo_title: { _truncated: true } }],
    [
      "a withheld title and version",
      { clientInfo_title: { _withheld: true }, clientInfo_version: { _withheld: true } },
    ],
    [
      "types and booleans under a defined capability",
      { capabilities: { roots: { a: ["string", "number", true, null, {}] } } },
    ],
    [
      "a capability key list",
      { capabilities: { _truncated: true, keys: ["roots"], keys_complete: false } },
    ],
  ])("is accepted with %s", (_what, fields) => {
    expect(accepts(withShape(fields))).toBe(true);
  });
});
