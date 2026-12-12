import { describe, expect, it } from "vitest";
import { firstParagraph, numberedItems, readDoc, section } from "../docs.ts";

const spec = readDoc("pilot-spec.md");

// The six questions of blues/canimcp#32, in the order the issue asks them.
const QUESTIONS = [
  "1. Is it useful, and does it overlap with the conformance harness?",
  "2. Where does the collector live?",
  "3. Should observed traffic be its own provenance type?",
  "4. What corroboration is required, and how can it be gamed?",
  "5. How are `clientInfo`, identity and version history handled?",
  "6. What does the collector avoid retaining?",
];

describe("the pilot spec's six questions", () => {
  for (const heading of QUESTIONS) {
    it(`has a heading "${heading}" whose first sentence states the decision`, () => {
      const text = section(spec, heading);
      expect(firstParagraph(text)).toMatch(/^\*\*Decision: [^*]+\.\*\*/);
    });
  }

  it("answers question 1 with complement, not extend", () => {
    expect(firstParagraph(section(spec, QUESTIONS[0]!))).toContain(
      "complements the conformance harness and does not extend it",
    );
  });

  it("answers question 3 with the provenance value observed", () => {
    expect(firstParagraph(section(spec, QUESTIONS[2]!))).toContain("`observed`");
  });
});

describe("the privacy section", () => {
  const privacy = section(spec, QUESTIONS[5]!);
  const block = (start: string): string => {
    const match = new RegExp("```\\n(" + start + "[\\s\\S]*?)```").exec(privacy);
    if (match === null) throw new Error(`No code block starting "${start}"`);
    return match[1]!;
  };

  it("holds a plain list of recorded fields, with the caps and the truncation rule", () => {
    const recorded = block("Recorded for each observation:");
    for (const item of [
      "protocol revision, as sent",
      "clientInfo name, version and title",
      "declared capabilities, verbatim",
      "header presence and match facts",
      "the JSON-RPC method",
      "the date and time",
      "an optional reporter label",
      "a random observation id",
      "capped at 200 characters",
      "capped at 8 KiB",
      '{"_truncated": true} plus the list of top-level keys',
    ]) {
      expect(recorded, item).toContain(item);
    }
  });

  it("holds a plain list of items never recorded", () => {
    const never = block("Never recorded:");
    for (const item of [
      "IP address",
      "User-Agent",
      "Authorization and Cookie headers",
      "the Mcp-Name value, because it can be a resource URI",
      "the Origin value",
      "a session id the probe did not mint",
      "tool arguments",
    ]) {
      expect(never, item).toContain(item);
    }
  });

  it("states the data statement as pseudonymous reporter labels only", () => {
    expect(privacy).toContain("personal_data_stored: 'pseudonymous reporter labels only'");
    expect(spec).not.toContain("'none'");
  });
});

describe("the dual-era blind spot", () => {
  it("has its own section that names the legacy-only endpoint path follow-up", () => {
    const text = section(spec, "The dual-era blind spot");
    expect(text).toContain("legacy-only endpoint path");
    expect(text).toContain("HTTP+SSE");
  });
});

describe("the mapping table", () => {
  const table = section(spec, QUESTIONS[2]!)
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| ---"));

  it("has no row for logging.message, subscriptions.listen or any tasks feature", () => {
    for (const row of table) {
      const featureCell = row.split(" | ")[1] ?? "";
      expect(featureCell, row).not.toMatch(/logging\.message|subscriptions\.listen|tasks\./);
    }
  });

  it("marks transport.sse as reported only", () => {
    const row = table.find((line) => line.includes("`transport.sse`"));
    expect(row).toBeDefined();
    expect(row).toMatch(/Reported only/i);
  });

  it("proposes every row the issue lists", () => {
    for (const feature of [
      "core.stateless",
      "core.discovery",
      "tools.list",
      "tools.call",
      "transport.streamable_http",
      "roots.list",
      "sampling.createMessage",
      "sampling.tools",
      "elicitation.create",
      "elicitation.url",
      "transport.sse",
    ]) {
      expect(
        table.some((row) => row.includes(`| \`${feature}\``)),
        feature,
      ).toBe(true);
    }
  });
});

describe("the questions for Brandon", () => {
  const questions = numberedItems(section(spec, "Questions for Brandon"));

  it("gives every question a recommended default", () => {
    expect(questions.length).toBeGreaterThanOrEqual(12);
    for (const question of questions) {
      expect(question, question).toMatch(/\*Recommended: /);
    }
  });

  it("covers every topic the issue asks about", () => {
    const titles = questions.map((question) => /^\*\*([^*]+)\.\*\*/.exec(question)?.[1]);
    expect(titles).toEqual(
      expect.arrayContaining([
        "Staging",
        "Yes only",
        "The mapping table",
        "Protocol version",
        "Precedence",
        "Delivery",
        "Placeholder conformance cells",
        "Label and badge",
        "Where to track the work",
        "Reporter labels",
        "Hosting",
      ]),
    );
  });
});

describe("the schema sketch", () => {
  it("is embedded in the spec exactly as in docs/observation-report.schema.json", () => {
    const match =
      /<!-- schema-sketch:start -->\n```json\n([\s\S]*?)\n```\n<!-- schema-sketch:end -->/.exec(
        spec,
      );
    expect(match).not.toBeNull();
    expect(match![1]).toBe(readDoc("observation-report.schema.json").trimEnd());
  });
});
