import { describe, expect, it } from "vitest";
import { numberedItems, readDoc, section } from "../docs.ts";

const comment = readDoc("canimcp-32-comment.md");
const spec = readDoc("pilot-spec.md");

describe("the drafted comment for blues/canimcp#32", () => {
  it("links both documents", () => {
    expect(comment).toContain("/docs/pilot-spec.md");
    expect(comment).toContain("/docs/sample-observation-report.json");
  });

  it("asks for a yes, a no or an amendment per question", () => {
    expect(comment).toMatch(/A yes, a no or an amendment per question/);
  });

  it("lists every question for Brandon from the spec, with its recommended default", () => {
    // The question wording may differ slightly (the comment points into the
    // spec), but the title and the recommended default must be the same.
    const key = (item: string) => ({
      title: /^\*\*([^*]+)\.\*\*/.exec(item)?.[1],
      recommended: /\*Recommended: [^*]+\*/.exec(item)?.[0],
    });
    const fromSpec = numberedItems(section(spec, "Questions for Brandon")).map(key);
    const fromComment = numberedItems(comment).map(key);
    expect(fromComment).toEqual(fromSpec);
    for (const item of fromComment) expect(item.recommended, item.title).toBeDefined();
  });
});
