import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  firstParagraph,
  numberedItems,
  readDoc,
  section,
  tableRows,
} from "../docs.ts";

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
  const block = (start: string): string[] => {
    const match = new RegExp("```\\n" + start + "\\n([\\s\\S]*?)```").exec(privacy);
    if (match === null) throw new Error(`No code block starting "${start}"`);
    return match[1]!.trimEnd().split("\n");
  };

  it("holds exactly the plain list of recorded fields, with the caps and the truncation rule", () => {
    expect(block("Recorded for each observation:")).toEqual([
      "- protocol revision, as sent",
      "- clientInfo name, version and title",
      "- declared capabilities: values under the keys the MCP specification defines (sampling, elicitation, roots, tasks) as sent, and under every other key only each value's type",
      "- header presence and match facts (whether a header was present, and whether it matched the body), never the header value",
      "- the JSON-RPC method",
      "- the HTTP method, and the Accept header reduced to a preference (JSON, SSE, both or neither)",
      "- whether an Origin header was present, and whether the probe accepted it",
      "- the reply: HTTP status, JSON-RPC error code, and the protocol revision the probe negotiated",
      "- the date and time the request arrived",
      "- an optional reporter label, from the endpoint path",
      "- a random observation id",
      "- the session id the probe minted, used as the encounter id that joins a legacy session's requests",
      'Every stored string is capped at 200 characters, including each string under a capability key the MCP specification defines. Over the cap, the stored value is {"_truncated": true}.',
      'Under experimental, extensions and any other capability key the MCP specification does not define, every value is replaced by its JSON type name ("string", "number", "boolean" or "null"). Keys, nesting and array lengths are kept. A capability key longer than 200 characters is left out at every depth, because a key is free text too.',
      'Capabilities are capped at 8 KiB. Over the cap, the stored value is {"_truncated": true} plus the list of top-level keys and keys_complete. A key longer than 200 characters is left out, keys are added in the order received until one more would take the serialized value over 8 KiB, and keys_complete is false if any key was left out.',
    ]);
  });

  it("holds exactly the plain list of items never recorded", () => {
    expect(block("Never recorded:")).toEqual([
      "- IP address, or any hash of it",
      "- User-Agent",
      "- Authorization and Cookie headers",
      "- the Mcp-Name value, because it can be a resource URI",
      "- the Origin value",
      "- a session id the probe did not mint",
      "- tool arguments, or any other part of a request body beyond the declarations above",
    ]);
  });

  it("never lists a never-recorded item among the recorded fields", () => {
    const recorded = block("Recorded for each observation:").join("\n");
    for (const item of [
      "User-Agent",
      "IP address",
      "Authorization",
      "Cookie",
      "Mcp-Name",
      "tool arguments",
    ]) {
      expect(recorded, item).not.toContain(item);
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
  // Only the table under "### Proposed mapping", not the worked example below it.
  const mappingSection = section(spec, QUESTIONS[2]!);
  const from = mappingSection.indexOf("### Proposed mapping");
  const tableText = mappingSection
    .slice(from)
    .split("\n\n")
    .find((block) => block.startsWith("| Protocol fact"));
  // The first row is the header.
  const rows = tableRows(tableText ?? "").slice(1);
  const features = rows.map((cells) => cells[1] ?? "");

  it("is found under its heading", () => {
    expect(rows.length).toBeGreaterThan(0);
  });

  it("has no row for logging.message, subscriptions.listen or any tasks or skills feature", () => {
    for (const row of rows) {
      expect(row.join(" | "), row[0]).not.toMatch(
        /logging\.message|subscriptions\.listen|tasks\.|skills\./,
      );
    }
  });

  it("marks transport.sse as reported only", () => {
    const row = rows.find((cells) => cells[1] === "`transport.sse`");
    expect(row?.[2]).toMatch(/^\*\*Reported only/);
  });

  it("proposes exactly the rows the issue lists, each for its protocol fact", () => {
    expect(features).toEqual([
      "`core.stateless`",
      "`core.discovery`",
      "`tools.list`",
      "`tools.call`",
      "`transport.streamable_http`",
      "`roots.list`",
      "`sampling.createMessage`",
      "`sampling.tools`",
      "`elicitation.create`",
      "`elicitation.url`",
      "`transport.sse`",
    ]);
    const factFor = (feature: string) => rows.find((cells) => cells[1] === `\`${feature}\``)?.[0];
    expect(factFor("core.stateless")).toMatch(/modern/);
    expect(factFor("core.discovery")).toContain("`server/discover`");
    expect(factFor("tools.list")).toContain("`tools/list`");
    expect(factFor("tools.call")).toContain("`tools/call`");
    expect(factFor("transport.streamable_http")).toMatch(/POST/);
    expect(factFor("roots.list")).toContain("`roots`");
    expect(factFor("sampling.createMessage")).toContain("`sampling`");
    expect(factFor("sampling.tools")).toContain("`sampling.tools`");
    expect(factFor("elicitation.create")).toContain("`elicitation`");
    expect(factFor("elicitation.url")).toContain("`elicitation.url`");
    expect(factFor("transport.sse")).toMatch(/GET/);
  });
});

describe("the questions for Brandon", () => {
  const questions = numberedItems(section(spec, "Questions for Brandon"));

  it("gives every question a recommended default", () => {
    expect(questions.length).toBeGreaterThanOrEqual(12);
    for (const question of questions) {
      // Emphasis may be written `*…*` or `_…_`; formatters change one into the other.
      expect(question, question).toMatch(/[*_]Recommended: /);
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
        "Recorded data",
        "Hosting",
      ]),
    );
  });
});

describe("the schema sketch", () => {
  // Compares the parsed JSON, not the text, so either copy can be reformatted on its own.
  it("is embedded in the spec with the same content as docs/observation-report.schema.json", () => {
    const match =
      /<!-- schema-sketch:start -->\s*```json\n([\s\S]*?)\n```\s*<!-- schema-sketch:end -->/.exec(
        spec,
      );
    expect(match).not.toBeNull();
    expect(canonicalJson(JSON.parse(match![1]!))).toBe(
      canonicalJson(JSON.parse(readDoc("observation-report.schema.json"))),
    );
  });
});
