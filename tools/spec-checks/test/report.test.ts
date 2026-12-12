import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, readDoc, section } from "../docs.ts";
import { compileReportValidator } from "../report-validator.ts";

type Shape = {
  shape_id: string;
  clientInfo_name: string | null;
  clientInfo_suppressed: boolean;
  clientInfo_version: unknown;
  clientInfo_title: unknown;
  protocol_revision: string;
  era: string;
  capabilities: Record<string, unknown> | null;
  methods: Record<string, { requests: number; reporters: number }>;
};
type Report = {
  report_version: number;
  data_statement: Record<string, string>;
  shapes: Shape[];
  clients: { clientInfo_name: string; shape_ids: string[] }[];
};

/** The fields a shape id is computed over, as the schema describes. */
const PUBLISHED_FIELDS = [
  "clientInfo_name",
  "clientInfo_suppressed",
  "clientInfo_version",
  "clientInfo_title",
  "protocol_revision",
  "era",
  "capabilities",
] as const;

const reportText = readDoc("sample-observation-report.json");
const report = JSON.parse(reportText) as Report;
const spec = readDoc("pilot-spec.md");

describe("the sample report", () => {
  it("validates against the schema sketch with Ajv (draft-07, allErrors)", () => {
    const validate = compileReportValidator();
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
  });

  it("has a data statement of pseudonymous reporter labels only, and the string none nowhere", () => {
    const values = [...reportText.matchAll(/"personal_data_stored":\s*"([^"]*)"/g)].map(
      (match) => match[1],
    );
    expect(values).toEqual(["pseudonymous reporter labels only"]);
    expect(reportText).not.toMatch(/['"]none['"]/);
  });

  it("publishes only the key paths of extensions and experimental capabilities", () => {
    for (const shape of report.shapes) {
      for (const key of ["extensions", "experimental"]) {
        const value = shape.capabilities?.[key];
        if (value === undefined) continue;
        expect(Object.keys(value as object), `${shape.shape_id} ${key}`).toEqual(["key_paths"]);
        for (const path of (value as { key_paths: unknown[] }).key_paths) {
          expect(Array.isArray(path) && path.every((part) => typeof part === "string")).toBe(true);
        }
      }
    }
  });

  // Covers "named in the spec or marked as suppressed". That each shape came
  // from the field test is a manual check against the logs (see the feature file).
  it("names the client behind every shape in the spec, and marks suppressed shapes", () => {
    const table = section(spec, "The sample report");
    for (const shape of report.shapes) {
      const row = table.split("\n").find((line) => line.startsWith(`| \`${shape.shape_id}\``));
      expect(row, shape.shape_id).toBeDefined();
      expect(row, shape.shape_id).toContain(
        shape.clientInfo_suppressed
          ? "| suppressed |"
          : `| published (\`${shape.clientInfo_name}\`) |`,
      );
    }
  });

  it("computes each shape id over the published fields only", () => {
    for (const shape of report.shapes) {
      const published = Object.fromEntries(PUBLISHED_FIELDS.map((field) => [field, shape[field]]));
      const id = createHash("sha256").update(canonicalJson(published)).digest("hex").slice(0, 16);
      expect(shape.shape_id).toBe(id);
    }
  });

  it("withholds the name and title of every suppressed shape", () => {
    for (const shape of report.shapes.filter((entry) => entry.clientInfo_suppressed)) {
      expect(shape.clientInfo_name, shape.shape_id).toBeNull();
      expect(shape.clientInfo_title, shape.shape_id).toBeNull();
    }
  });

  it("lists each published client with the ids of all its shapes, and no suppressed client", () => {
    const published = report.shapes.filter((shape) => shape.clientInfo_name !== null);
    for (const shape of published) {
      const client = report.clients.find(
        (entry) => entry.clientInfo_name === shape.clientInfo_name,
      );
      expect(client?.shape_ids, shape.shape_id).toContain(shape.shape_id);
    }
    const publishedNames = new Set(published.map((shape) => shape.clientInfo_name));
    for (const client of report.clients) {
      expect(publishedNames.has(client.clientInfo_name), client.clientInfo_name).toBe(true);
    }
  });
});

describe("the schema sketch", () => {
  const validate = compileReportValidator();
  const firstShape = (changed: Report): Record<string, unknown> =>
    changed.shapes[0] as unknown as Record<string, unknown>;

  it("accepts a shape whose client sent no clientInfo", () => {
    const changed = structuredClone(report);
    Object.assign(firstShape(changed), {
      clientInfo_name: null,
      clientInfo_suppressed: false,
      clientInfo_version: null,
      clientInfo_title: null,
      capabilities: null,
    });
    expect(validate(changed), JSON.stringify(validate.errors)).toBe(true);
  });

  it("accepts a string over 200 characters stored as the truncation marker", () => {
    const changed = structuredClone(report);
    firstShape(changed)["clientInfo_version"] = { _truncated: true };
    expect(validate(changed), JSON.stringify(validate.errors)).toBe(true);
  });

  it("rejects a string longer than 200 characters", () => {
    const changed = structuredClone(report);
    firstShape(changed)["clientInfo_title"] = "x".repeat(201);
    expect(validate(changed)).toBe(false);
  });

  it("accepts capabilities stored as the truncation marker with the top-level keys", () => {
    const changed = structuredClone(report);
    firstShape(changed)["capabilities"] = {
      _truncated: true,
      keys: ["roots", "elicitation"],
      keys_complete: false,
    };
    expect(validate(changed), JSON.stringify(validate.errors)).toBe(true);
  });

  it("rejects a truncation marker that does not say whether its key list is complete", () => {
    const changed = structuredClone(report);
    firstShape(changed)["capabilities"] = { _truncated: true, keys: ["roots"] };
    expect(validate(changed)).toBe(false);
  });

  it("rejects a key longer than 200 characters in the truncation marker's key list", () => {
    const changed = structuredClone(report);
    firstShape(changed)["capabilities"] = {
      _truncated: true,
      keys: ["k".repeat(201)],
      keys_complete: true,
    };
    expect(validate(changed)).toBe(false);
  });

  it("rejects an extensions value published verbatim instead of as key paths", () => {
    const changed = structuredClone(report);
    firstShape(changed)["capabilities"] = {
      ...changed.shapes[0]!.capabilities,
      extensions: { "io.modelcontextprotocol/tasks": {} },
    };
    expect(validate(changed)).toBe(false);
  });

  it("rejects a capability key the specification does not define, published verbatim", () => {
    const changed = structuredClone(report);
    firstShape(changed)["capabilities"] = {
      ...changed.shapes[0]!.capabilities,
      vendorThing: { secret: "x" },
    };
    expect(validate(changed)).toBe(false);
  });

  it("rejects a suppressed shape that still publishes its title", () => {
    const changed = structuredClone(report);
    const suppressed = changed.shapes.find((shape) => shape.clientInfo_suppressed)!;
    suppressed.clientInfo_title = "internal-project";
    expect(validate(changed)).toBe(false);
  });

  it("rejects a method count without its own reporters count", () => {
    const changed = structuredClone(report);
    (changed.shapes[0]!.methods as Record<string, unknown>)["tools/list"] = 2;
    expect(validate(changed)).toBe(false);
  });

  it("rejects a method name outside the defined client methods", () => {
    const changed = structuredClone(report);
    changed.shapes[0]!.methods = {
      ...changed.shapes[0]!.methods,
      "private/project": { requests: 1, reporters: 0 },
    };
    expect(validate(changed)).toBe(false);
  });

  it("rejects a report_version other than 1", () => {
    const changed = { ...structuredClone(report), report_version: 2 };
    expect(validate(changed)).toBe(false);
  });

  it("rejects a report whose data statement says none", () => {
    const changed = structuredClone(report);
    changed.data_statement["personal_data_stored"] = "none";
    expect(validate(changed)).toBe(false);
  });
});
