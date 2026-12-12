import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, readDoc, section } from "../docs.ts";
import { compileReportValidator } from "../report-validator.ts";

type Shape = {
  shape_id: string;
  clientInfo: Record<string, unknown>;
  protocol_revision: string;
  era: string;
  capabilities: Record<string, unknown>;
};
type Report = { shapes: Shape[]; clients: { name: string; shape_ids: string[] }[] };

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
      (m) => m[1],
    );
    expect(values).toEqual(["pseudonymous reporter labels only"]);
    expect(reportText).not.toMatch(/['"]none['"]/);
  });

  it("publishes only the key paths of extensions and experimental capabilities", () => {
    for (const shape of report.shapes) {
      for (const key of ["extensions", "experimental"]) {
        const value = shape.capabilities[key];
        if (value === undefined) continue;
        expect(Object.keys(value as object), `${shape.shape_id} ${key}`).toEqual(["key_paths"]);
        const paths = (value as { key_paths: unknown[] }).key_paths;
        for (const path of paths) {
          expect(Array.isArray(path) && path.every((part) => typeof part === "string")).toBe(true);
        }
      }
    }
  });

  it("names the client behind every shape in the spec, or marks the shape suppressed", () => {
    const table = section(spec, "The sample report");
    for (const shape of report.shapes) {
      const row = table.split("\n").find((line) => line.startsWith(`| \`${shape.shape_id}\``));
      expect(row, shape.shape_id).toBeDefined();
      const suppressed = shape.clientInfo["clientInfo_suppressed"] === true;
      expect(row, shape.shape_id).toContain(suppressed ? "| suppressed |" : "| published (");
    }
  });

  it("computes each shape id over the published fields only", () => {
    for (const shape of report.shapes) {
      const published = {
        clientInfo: shape.clientInfo,
        protocol_revision: shape.protocol_revision,
        era: shape.era,
        capabilities: shape.capabilities,
      };
      const id = createHash("sha256").update(canonicalJson(published)).digest("hex").slice(0, 16);
      expect(shape.shape_id).toBe(id);
    }
  });

  it("lists each published client with the ids of all its shapes", () => {
    const published = report.shapes.filter((shape) => typeof shape.clientInfo["name"] === "string");
    for (const shape of published) {
      const client = report.clients.find((entry) => entry.name === shape.clientInfo["name"]);
      expect(client?.shape_ids, shape.shape_id).toContain(shape.shape_id);
    }
  });
});

describe("the schema sketch", () => {
  const validate = compileReportValidator();

  it("rejects a report whose data statement says none", () => {
    const changed = structuredClone(report) as unknown as {
      data_statement: Record<string, string>;
    };
    changed.data_statement["personal_data_stored"] = "none";
    expect(validate(changed)).toBe(false);
  });

  it("rejects an extensions value that is published verbatim instead of as key paths", () => {
    const changed = structuredClone(report);
    changed.shapes[0]!.capabilities["extensions"] = { "io.modelcontextprotocol/tasks": {} };
    expect(validate(changed)).toBe(false);
  });

  it("rejects a string longer than 200 characters", () => {
    const changed = structuredClone(report);
    changed.shapes[0]!.clientInfo["title"] = "x".repeat(201);
    expect(validate(changed)).toBe(false);
  });

  it("accepts capabilities stored as the truncation marker with the top-level keys", () => {
    const changed = structuredClone(report);
    changed.shapes[0]!.capabilities = {
      _truncated: true,
      top_level_keys: ["roots", "elicitation"],
    };
    expect(validate(changed)).toBe(true);
  });
});
