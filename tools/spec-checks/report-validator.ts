import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import ajvFormats from "ajv-formats";

// ajv-formats is CommonJS and sets both `module.exports` and `exports.default`
// to the plugin (node_modules/ajv-formats/dist/index.js). Under `nodenext`,
// TypeScript types the default import as the module object, so the plugin is
// read from `.default`, which exists at runtime too.
const addFormats = ajvFormats.default;

/**
 * The Ajv class from the package main entry validates draft-07 schemas. `allErrors` reports every
 * failure, not only the first, and `strict` turns schema mistakes (such as an
 * unknown keyword) into errors instead of silently ignoring them.
 */
export function compileReportValidator() {
  const schema: unknown = JSON.parse(
    readFileSync(new URL("../../docs/observation-report.schema.json", import.meta.url), "utf8"),
  );
  const ajv = new Ajv({ allErrors: true, strict: true });
  addFormats(ajv);
  return ajv.compile(schema as object);
}
