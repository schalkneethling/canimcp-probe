// Writes the observation report's JSON Schema from its Zod definition
// (src/report/schema.ts): the committed copy, and the copy the probe serves at
// the schema's $id. A test fails when either differs from the definition.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { reportSchemaText } from "../src/report/schema.ts";

for (const path of [
  "schema/observation-report.v1.json",
  "public/schema/observation-report/v1.json",
]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, reportSchemaText());
}
