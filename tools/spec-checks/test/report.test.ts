import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ObservationReport } from "../../../src/report/schema.ts";
import { canonicalJson, readDoc, section, tableRows } from "../docs.ts";
import { compileReportValidator } from "../report-validator.ts";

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
const report = JSON.parse(reportText) as ObservationReport;
const spec = readDoc("pilot-spec.md");

describe("the sample report", () => {
  it("validates against the report schema with Ajv (draft-07, allErrors)", () => {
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
        const value = (shape.capabilities as Record<string, unknown> | null)?.[key];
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
    const rows = tableRows(section(spec, "The sample report"));
    for (const shape of report.shapes) {
      const row = rows.find((cells) => cells[0] === `\`${shape.shape_id}\``);
      expect(row, shape.shape_id).toBeDefined();
      expect(row, shape.shape_id).toContain(
        shape.clientInfo_suppressed ? "suppressed" : `published (\`${shape.clientInfo_name}\`)`,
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
