// Validates docs/sample-observation-report.json against
// docs/observation-report.schema.json with Ajv (draft-07, allErrors), the
// check the issue #3 acceptance criteria name. Exit code 0 when it passes.
import { readFileSync } from "node:fs";
import { compileReportValidator } from "./report-validator.ts";

const docs = new URL("../../docs/", import.meta.url);
const report: unknown = JSON.parse(
  readFileSync(new URL("sample-observation-report.json", docs), "utf8"),
);
const validate = compileReportValidator();
if (validate(report)) {
  console.log(
    "docs/sample-observation-report.json is valid against docs/observation-report.schema.json",
  );
} else {
  console.error(JSON.stringify(validate.errors, null, 2));
  process.exitCode = 1;
}
