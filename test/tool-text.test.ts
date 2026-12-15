import { describe, expect, it } from "vite-plus/test";
import type { ObservedRequest } from "../src/observation.ts";
import { describeObservation } from "../src/tool-text.ts";

const FORGET_URL = "https://probe.example.test/forget";

const observed: ObservedRequest = {
  observationId: "6f1c2b9e-3d4a-4e5f-8a7b-0c1d2e3f4a5b",
  receivedAt: "2026-12-14T09:30:00.000Z",
  reporterLabel: "my_label-01",
  httpMethod: "POST",
  accept: "both",
  origin: "absent",
  headers: {
    protocolVersion: { present: true, matchesBody: true },
    method: { present: true, matchesBody: true },
    name: { present: false, matchesBody: null },
    sessionId: { present: false },
  },
  method: "tools/call",
  protocolRevision: "2026-07-28",
  era: "modern",
  clientInfo: { name: "test-client", version: "1.2.3", title: "" },
  capabilities: { roots: { listChanged: true }, elicitation: { form: {}, url: {} } },
  capabilitiesStoredAs: "verbatim",
  shapeId: "0123456789abcdef",
  classification: { kind: "modern", messageKind: "request", era: "modern" },
};

describe("tool text", () => {
  it("is one Label: value pair per line, with no alignment and no tables", () => {
    const text = describeObservation(observed, FORGET_URL);

    for (const line of text.split("\n")) {
      expect(line).toMatch(/^[A-Z][A-Za-z ]*: \S/);
    }
    expect(text).not.toMatch(/ {2}/);
    expect(text).not.toMatch(/^\s*\|/m);
    expect(text).not.toMatch(/\|\s*-{3}/);
    expect(text).toMatchSnapshot();
  });

  it("tells not sent apart from empty, and truncated from both", () => {
    const lines = describeObservation(
      {
        ...observed,
        clientInfo: { name: { _truncated: true }, version: null, title: "" },
        capabilities: null,
        capabilitiesStoredAs: null,
      },
      FORGET_URL,
    ).split("\n");

    expect(lines).toContain("Client name: (longer than 200 characters, not stored)");
    expect(lines).toContain("Client version: (not sent)");
    expect(lines).toContain('Client title: ""');
    expect(lines).toContain("Capabilities: (not sent)");
  });

  it("keeps one line per label when a client sends line breaks", () => {
    const text = describeObservation(
      { ...observed, clientInfo: { name: "two\nlines\r\nhere", version: "1", title: null } },
      FORGET_URL,
    );
    expect(text.split("\n")).toContain('Client name: "two\\nlines\\r\\nhere"');
  });

  it("says whether the client sent no clientInfo at all", () => {
    const lines = describeObservation({ ...observed, clientInfo: null }, FORGET_URL).split("\n");
    expect(lines).toContain("Client info: (not sent)");
    expect(lines.some((line) => line.startsWith("Client name:"))).toBe(false);
  });
});

describe("tool text for every stored form", () => {
  const linesFor = (changes: Partial<ObservedRequest>) =>
    describeObservation({ ...observed, ...changes }, FORGET_URL).split("\n");

  it("describes truncated capabilities with their key list", () => {
    const complete = linesFor({
      capabilities: { _truncated: true, keys: ["roots"], keys_complete: true },
      capabilitiesStoredAs: "key-list",
    });
    expect(complete).toContain(
      'Capabilities: (over 8 KiB, not stored; complete list of top-level keys: ["roots"])',
    );
    const partial = linesFor({
      capabilities: { _truncated: true, keys: [], keys_complete: false },
      capabilitiesStoredAs: "key-list",
    });
    expect(partial).toContain(
      "Capabilities: (over 8 KiB, not stored; incomplete list of top-level keys: [])",
    );
  });

  it("shows capabilities a client sent in the probe's own forms as what they are", () => {
    // Small enough to be stored verbatim, so the text must not call it truncated.
    const lookalike = { _truncated: true, keys: ["a"], keys_complete: true };
    expect(linesFor({ capabilities: lookalike, capabilitiesStoredAs: "verbatim" })).toContain(
      `Capabilities: ${JSON.stringify(lookalike)}`,
    );
    expect(
      linesFor({ capabilities: { _type: "string" }, capabilitiesStoredAs: "verbatim" }),
    ).toContain('Capabilities: {"_type":"string"}');
  });

  it("describes capabilities that were not an object by their type", () => {
    expect(
      linesFor({ capabilities: { _type: "string" }, capabilitiesStoredAs: "type-only" }),
    ).toContain("Capabilities: (a value of type string, not stored)");
  });

  it("describes a value that was not a string by its type", () => {
    expect(linesFor({ method: { _type: "number" } })).toContain(
      "Method: (a value of type number, not stored)",
    );
  });

  it("describes each header fact", () => {
    const lines = linesFor({
      headers: {
        protocolVersion: { present: true, matchesBody: false },
        method: { present: true, matchesBody: null },
        name: { present: false, matchesBody: null },
        sessionId: { present: true },
      },
    });
    expect(lines).toContain("Protocol version header: present, disagrees with the body");
    expect(lines).toContain("Method header: present, nothing in the body to compare it with");
    expect(lines).toContain("Name header: absent");
    expect(lines).toContain("Session id header: present");
  });

  it("says when there is no label, era or shape", () => {
    const lines = linesFor({ reporterLabel: null, era: null, shapeId: null });
    expect(lines).toContain("Reporter label: (none)");
    expect(lines).toContain("Era: (not known)");
    expect(lines).toContain("Shape id: (none)");
  });
});
