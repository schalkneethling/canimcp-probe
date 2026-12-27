import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import privacyLists from "../src/privacy-lists.json" with { type: "json" };
import {
  createHarness,
  describeObservationCall,
  modernRequest,
  serialisedStore,
} from "./helpers.ts";

describe("identifying headers", () => {
  it("stores none of the identifying header names or values", async () => {
    const harness = createHarness();
    const identifying = {
      authorization: "Bearer secret-token-value",
      cookie: "session=cookie-value",
      "user-agent": "agent-string/9.9",
      "x-forwarded-for": "203.0.113.7",
      "cf-connecting-ip": "198.51.100.23",
    };
    const response = await harness.serve(describeObservationCall({ headers: identifying }));
    await response.text();
    await harness.settle();

    const stored = serialisedStore(harness.store).toLowerCase();
    expect(harness.store.rows()).toHaveLength(1);
    for (const [name, value] of Object.entries(identifying)) {
      expect(stored).not.toContain(name);
      expect(stored).not.toContain(value.toLowerCase());
    }
  });
});

describe("Mcp-Name", () => {
  it("records only presence and match for a resource URI", async () => {
    const harness = createHarness();
    const uri = "file:///home/alice/secret.txt";
    const response = await harness.serve(modernRequest("resources/read", { uri }));
    await response.text();
    await harness.settle();

    const [row] = harness.store.rows();
    expect(row?.headers.name).toEqual({ present: true, matchesBody: true });
    expect(serialisedStore(harness.store)).not.toContain("alice");
  });

  it("records a header that disagrees with the body", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      modernRequest(
        "resources/read",
        { uri: "file:///home/alice/a.txt" },
        { headers: { "mcp-name": "file:///home/alice/b.txt" } },
      ),
    );
    await response.text();
    await harness.settle();

    const [row] = harness.store.rows();
    expect(row?.headers.name).toEqual({ present: true, matchesBody: false });
    // The SDK reaches the same verdict, so the copied comparison has not drifted.
    expect(row?.reply.errorCode).toBe(-32020);
    expect(serialisedStore(harness.store)).not.toContain("alice");
  });

  it("decodes a Base64 sentinel the way the SDK does", async () => {
    const harness = createHarness();
    const name = "describe_observation";
    const response = await harness.serve(
      describeObservationCall({ headers: { "mcp-name": `=?base64?${btoa(name)}?=` } }),
    );
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(harness.store.rows()[0]?.headers.name).toEqual({ present: true, matchesBody: true });
  });
});

/** The `- ` items of the fenced block that follows `heading` in the pilot spec. */
function specBlock(heading: string): string[] {
  const spec = readFileSync(path.join(import.meta.dirname, "../docs/pilot-spec.md"), "utf8");
  const start = spec.indexOf(heading);
  expect(start, `heading "${heading}" in the pilot spec`).toBeGreaterThan(-1);
  const fence = spec.indexOf("```", start);
  const end = spec.indexOf("```", fence + 3);
  return spec
    .slice(spec.indexOf("\n", fence) + 1, end)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

describe("pilot spec lists", () => {
  it("records what the pilot spec says is recorded, item for item", () => {
    const [title, ...lines] = specBlock("### What is recorded");
    expect(title).toBe("Recorded for each observation:");
    const items = lines.filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
    const rules = lines.filter((line) => !line.startsWith("- "));
    expect(privacyLists.recorded).toEqual(items);
    expect(privacyLists.recordedRules).toEqual(rules);
  });

  it("states the types-only rule for strings and numbers, and never says capabilities are stored verbatim", () => {
    expect(JSON.stringify(privacyLists)).not.toMatch(/verbatim/i);
    expect(privacyLists.recordedRules.join(" ")).toContain(
      "every string and number is replaced by its JSON type name",
    );
  });

  it("never records what the pilot spec says is never recorded, item for item", () => {
    const [title, ...lines] = specBlock("### What is never recorded");
    expect(title).toBe("Never recorded:");
    expect(lines.every((line) => line.startsWith("- "))).toBe(true);
    expect(privacyLists.neverRecorded).toEqual(lines.map((line) => line.slice(2)));
  });
});
