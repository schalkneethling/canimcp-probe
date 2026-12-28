import { describe, expect, it } from "vite-plus/test";
import type { EncounterView } from "../src/encounter.ts";
import type { Observation, ObservedRequest } from "../src/observation.ts";
import {
  describeObservation,
  storageFacts,
  type RowStorage,
  type ToolTextContext,
} from "../src/tool-text.ts";

const FORGET_URL = "https://probe.example.test/forget";

/** The context of a stored row with no legacy session, changed by `changes`. */
function context(changes: Partial<ToolTextContext> = {}): ToolTextContext {
  return {
    forgetUrl: FORGET_URL,
    retentionDays: 90,
    storage: "stored",
    encounter: null,
    ...changes,
  };
}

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
    sessionId: "absent",
  },
  encounterId: null,
  method: "tools/call",
  protocolRevision: "2026-07-28",
  era: "modern",
  clientInfo: { name: "test-client", version: "1.2.3", title: "" },
  capabilities: { roots: { listChanged: true }, elicitation: { form: {}, url: {} } },
  capabilitiesStoredAs: "whole",
  shapeId: "0123456789abcdef",
  classification: { kind: "modern", messageKind: "request", era: "modern" },
};

describe("tool text", () => {
  it("is one Label: value pair per line, with no alignment and no tables", () => {
    const text = describeObservation(observed, context());

    for (const line of text.split("\n")) {
      expect(line).toMatch(/^[A-Z][A-Za-z ]*: \S/);
    }
    expect(text).not.toMatch(/ {2}/);
    expect(text).not.toMatch(/^\s*\|/m);
    expect(text).not.toMatch(/\|\s*-{3}/);
    expect(text).toMatchSnapshot();
  });

  it("says the row was stored, and for how many days, using the configured retention", () => {
    const lines = describeObservation(observed, context({ retentionDays: 30 })).split("\n");
    expect(lines).toContain(
      "Retention: the probe stored this observation, and deletes it after 30 days",
    );
    expect(lines).toContain(
      `Delete this observation: curl -i '${FORGET_URL}' -H 'Content-Type: application/json' -d '{"observation_id":"${observed.observationId}"}'`,
    );
  });

  it("calls a failed write unconfirmed and keeps the deletion command, because a rejected write may have committed", () => {
    const lines = describeObservation(observed, context({ storage: "failed" })).split("\n");
    expect(lines).toContain(
      "Retention: the probe could not confirm that it stored this observation; if it did, it deletes it after 90 days",
    );
    expect(lines).toContain(
      `Delete this observation: curl -i '${FORGET_URL}' -H 'Content-Type: application/json' -d '{"observation_id":"${observed.observationId}"}'`,
    );
  });

  it.each<RowStorage>(["stored", "failed", "after-reply"])(
    "gives the JSON the same facts as the text: %s",
    (storage) => {
      const facts = storageFacts(observed.observationId, context({ storage, retentionDays: 30 }));
      const lines = describeObservation(observed, context({ storage, retentionDays: 30 })).split(
        "\n",
      );
      expect(facts.status).toBe(storage);
      expect(facts.message).toContain("after 30 days");
      expect(lines).toContain(`Retention: ${facts.message}`);
      expect(lines).toContain(`Delete this observation: ${facts.deleteCommand}`);
    },
  );

  it("tells not sent apart from empty, and truncated from both", () => {
    const lines = describeObservation(
      {
        ...observed,
        clientInfo: { name: { _truncated: true }, version: null, title: "" },
        capabilities: null,
        capabilitiesStoredAs: null,
      },
      context(),
    ).split("\n");

    expect(lines).toContain("Client name: (longer than 200 characters, not stored)");
    expect(lines).toContain("Client version: (not sent)");
    expect(lines).toContain('Client title: ""');
    expect(lines).toContain("Capabilities: (not sent)");
  });

  it("keeps one line per label when a client sends line breaks", () => {
    const text = describeObservation(
      { ...observed, clientInfo: { name: "two\nlines\r\nhere", version: "1", title: null } },
      context(),
    );
    expect(text.split("\n")).toContain('Client name: "two\\nlines\\r\\nhere"');
  });

  it("says whether the client sent no clientInfo at all", () => {
    const lines = describeObservation({ ...observed, clientInfo: null }, context()).split("\n");
    expect(lines).toContain("Client info: (not sent)");
    expect(lines.some((line) => line.startsWith("Client name:"))).toBe(false);
  });
});

describe("tool text for every stored form", () => {
  const linesFor = (changes: Partial<ObservedRequest>) =>
    describeObservation({ ...observed, ...changes }, context()).split("\n");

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
    // Small enough to be stored whole, so the text must not call it truncated.
    const lookalike = { _truncated: true, keys: ["a"], keys_complete: true };
    expect(linesFor({ capabilities: lookalike, capabilitiesStoredAs: "whole" })).toContain(
      `Capabilities: ${JSON.stringify(lookalike)}`,
    );
    expect(
      linesFor({ capabilities: { _type: "string" }, capabilitiesStoredAs: "whole" }),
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
        sessionId: "foreign",
      },
    });
    expect(lines).toContain("Protocol version header: present, disagrees with the body");
    expect(lines).toContain("Method header: present, nothing in the body to compare it with");
    expect(lines).toContain("Name header: absent");
    expect(lines).toContain("Session id header: present, not minted by the probe");
  });

  it("says when there is no label, era or shape", () => {
    const lines = linesFor({ reporterLabel: null, era: null, shapeId: null });
    expect(lines).toContain(
      "Reporter label: (none; a client can send one in the Reporter-Label header, or in the URL as /mcp/r/<label>)",
    );
    expect(lines).toContain("Era: (not known)");
    expect(lines).toContain("Shape id: (none)");
  });
});

describe("tool text for a legacy session", () => {
  const legacyCall: ObservedRequest = {
    ...observed,
    headers: {
      protocolVersion: { present: true, matchesBody: null },
      method: { present: false, matchesBody: null },
      name: { present: false, matchesBody: null },
      sessionId: "minted",
    },
    encounterId: "00112233445566778899aabbccddeeff",
    protocolRevision: null,
    era: "legacy",
    clientInfo: null,
    capabilities: null,
    capabilitiesStoredAs: null,
    classification: { kind: "legacy", reason: "no-claim" },
  };
  const initialize: Observation = {
    ...legacyCall,
    observationId: "1a2b3c4d-0000-4000-8000-000000000000",
    receivedAt: "2026-12-14T09:29:59.000Z",
    method: "initialize",
    headers: { ...legacyCall.headers, sessionId: "absent" },
    protocolRevision: "2025-06-18",
    clientInfo: { name: "legacy-client", version: "0.9.0", title: null },
    capabilities: { roots: { listChanged: true } },
    capabilitiesStoredAs: "whole",
    classification: { kind: "legacy", reason: "initialize" },
    reply: { status: 200, errorCode: null, negotiatedRevision: "2025-06-18" },
  };
  const joined: EncounterView = {
    sessionId: "minted",
    rowsRead: true,
    initialize,
    sentInitialized: true,
    methods: ["initialize", "notifications/initialized", "GET", "tools/call"],
  };

  it("keeps one Label: value pair per line, a slash in a label included", () => {
    const text = describeObservation(legacyCall, context({ encounter: joined }));
    for (const line of text.split("\n")) {
      expect(line).toMatch(/^[A-Z][A-Za-z/ ]*: \S/);
    }
    expect(text).toMatchSnapshot();
  });

  it("shows the joined declaration and what else the client did", () => {
    const lines = describeObservation(legacyCall, context({ encounter: joined })).split("\n");
    expect(lines).toEqual(
      expect.arrayContaining([
        "Session id header: minted by the probe",
        "Echoed session id: yes",
        "Declaration: joined to this session's initialize request",
        "Negotiated version: 2025-06-18",
        "Declared protocol revision: 2025-06-18",
        "Declared client name: legacy-client",
        "Declared client version: 0.9.0",
        "Declared client title: (not sent)",
        'Declared capabilities: {"roots":{"listChanged":true}}',
        "Sent notifications/initialized: yes",
        "Method sequence: initialize, notifications/initialized, GET, tools/call",
      ]),
    );
  });

  it("quotes a method the client sent that is not a plain token, so it cannot break the line", () => {
    const lines = describeObservation(
      legacyCall,
      context({
        encounter: {
          ...joined,
          methods: ["initialize", "evil, method\nInjected: yes", { _truncated: true }],
        },
      }),
    ).split("\n");
    expect(lines).toContain(
      'Method sequence: initialize, "evil, method\\nInjected: yes", (longer than 200 characters, not stored)',
    );
    expect(lines).not.toContain("Injected: yes");
  });

  it("says no when the client sent no notifications/initialized", () => {
    const lines = describeObservation(
      legacyCall,
      context({
        encounter: {
          ...joined,
          sentInitialized: false,
        },
      }),
    ).split("\n");
    expect(lines).toContain("Sent notifications/initialized: no");
  });

  it("shows a declaration that sent no clientInfo", () => {
    const lines = describeObservation(
      legacyCall,
      context({
        encounter: {
          ...joined,
          initialize: { ...initialize, clientInfo: null },
        },
      }),
    ).split("\n");
    expect(lines).toContain("Declared client info: (not sent)");
  });

  it.each([
    [
      "absent",
      "the client sent no Mcp-Session-Id: the probe sends one only once it has stored the initialize, and the client must send it back",
      "no",
    ],
    ["foreign", "the Mcp-Session-Id the client sent was not minted by the probe", "no"],
    ["minted", "the probe has no initialize request stored for this session", "yes"],
  ] as const)(
    "explains an unjoined request whose session id is %s",
    (sessionId, reason, echoed) => {
      const lines = describeObservation(
        { ...legacyCall, headers: { ...legacyCall.headers, sessionId } },
        context({
          encounter: {
            sessionId,
            rowsRead: true,
            initialize: null,
            sentInitialized: false,
            methods: ["tools/call"],
          },
        }),
      ).split("\n");
      expect(lines).toContain(`Echoed session id: ${echoed}`);
      expect(lines).toContain(`Declaration: not joined, because ${reason}`);
      expect(lines.some((line) => line.startsWith("Method sequence"))).toBe(false);
    },
  );

  it("says the session could not be read, rather than that it has no initialize, when the store failed", () => {
    const lines = describeObservation(
      { ...legacyCall, headers: { ...legacyCall.headers, sessionId: "minted" } },
      context({
        encounter: {
          sessionId: "minted",
          rowsRead: false,
          initialize: null,
          sentInitialized: false,
          methods: ["tools/call"],
        },
      }),
    ).split("\n");
    expect(lines).toContain(
      "Declaration: not joined, because the probe could not read this session's stored requests",
    );
  });

  it("adds no session lines to a modern request", () => {
    const text = describeObservation(observed, context());
    expect(text).not.toContain("Echoed session id");
    expect(text).not.toContain("Declaration:");
  });
});

describe("method sequence length", () => {
  const encounter = (count: number) => ({
    sessionId: "minted" as const,
    rowsRead: true,
    initialize: null,
    sentInitialized: false,
    methods: Array.from({ length: count }, (_, index) => `m${index}`),
  });
  const sequenceOf = (count: number) =>
    describeObservation(
      observed,
      context({
        encounter: {
          ...encounter(count),
          initialize: {
            ...observed,
            method: "initialize",
            reply: { status: 200, errorCode: null, negotiatedRevision: "2025-06-18" },
          },
        },
      }),
    )
      .split("\n")
      .find((line) => line.startsWith("Method sequence: "));

  it("lists up to 50 steps in full", () => {
    expect(sequenceOf(50)).toBe(`Method sequence: ${encounter(50).methods.join(", ")}`);
  });

  it("lists the first 50 steps and counts the rest", () => {
    expect(sequenceOf(51)).toBe(`Method sequence: ${encounter(50).methods.join(", ")}, and 1 more`);
  });
});
