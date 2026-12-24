import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import ajvFormats from "ajv-formats";

export const COMMITTED_SCHEMA = "schema/observation-report.v1.json";

/**
 * The committed JSON Schema, compiled as canimcp compiles it: Ajv's draft-07
 * class, reporting every failure. `strict` turns a mistake in the schema, such
 * as an unknown keyword, into an error.
 */
export function compileCommittedSchema() {
  const ajv = new Ajv({ allErrors: true, strict: true });
  // ajv-formats is CommonJS and sets the plugin on `exports.default` too.
  ajvFormats.default(ajv);
  return ajv.compile(JSON.parse(readFileSync(COMMITTED_SCHEMA, "utf8")) as object);
}
