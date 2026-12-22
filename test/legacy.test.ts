import { describe, expect, it, vi } from "vite-plus/test";
import type { Observation } from "../src/observation.ts";
import { createInMemoryStore, type ObservationStore } from "../src/store.ts";
import {
  bareRequest,
  createHarness,
  describeObservationCall,
  LEGACY_VERSION,
  legacyInitialize,
  legacyRequest,
  messagesOf,
  serialisedStore,
} from "./helpers.ts";

const MINTED_FORM = /^([0-9a-f]{32})\.[0-9a-f]{64}$/;
const DESCRIBE = { name: "describe_observation", arguments: {} };

type Harness = ReturnType<typeof createHarness>;

/** Serves a legacy initialize and returns the session id the probe minted on it. */
async function initialize(harness: Harness, capabilities?: Record<string, unknown>) {
  const response = await harness.serve(legacyInitialize(capabilities));
  await response.text();
  await harness.settle();
  return response.headers.get("mcp-session-id");
}

/** The text of a describe_observation call's result. */
async function toolText(response: Response): Promise<string[]> {
  const [message] = (await messagesOf(response)) as [{ result: { content: { text: string }[] } }];
  return message.result.content[0]?.text.split("\n") ?? [];
}

/** initialize, notifications/initialized, tools/list and tools/call, each echoing `echo`. */
async function legacySequence(harness: Harness, echo: (minted: string) => string | undefined) {
  const minted = await initialize(harness);
  if (minted === null) throw new Error("expected a minted session id");
  const sessionId = echo(minted);
  const options = sessionId === undefined ? {} : { sessionId };
  await (
    await harness.serve(legacyRequest("notifications/initialized", undefined, options, null))
  ).text();
  await harness.settle();
  await (await harness.serve(legacyRequest("tools/list", {}, options))).text();
  await harness.settle();
  const call = await harness.serve(legacyRequest("tools/call", DESCRIBE, options));
  const lines = await toolText(call);
  await harness.settle();
  return { minted, lines };
}

describe("a legacy session", () => {
  it("mints a signed Mcp-Session-Id on the InitializeResult and keeps its encounter id", async () => {
    const harness = createHarness();
    const minted = await initialize(harness);

    const encounterId = MINTED_FORM.exec(minted ?? "")?.[1];
    expect(encounterId).toBeDefined();
    const [row] = harness.store.rows();
    expect(row).toMatchObject({
      method: "initialize",
      encounterId,
      headers: { sessionId: "absent" },
      reply: { status: 200, negotiatedRevision: LEGACY_VERSION },
    });
  });

  it("joins a tools/call that echoes the minted id to its initialize declaration", async () => {
    const harness = createHarness();
    const { minted, lines } = await legacySequence(harness, (id) => id);

    expect(lines).toContain("Session id header: minted by the probe");
    expect(lines).toContain("Echoed session id: yes");
    expect(lines).toContain("Negotiated version: 2025-06-18");
    expect(lines).toContain("Declared client name: legacy-client");
    expect(lines).toContain('Declared capabilities: {"roots":{"listChanged":true}}');
    expect(lines).toContain("Sent notifications/initialized: yes");
    expect(lines).toContain(
      "Method sequence: initialize, notifications/initialized, tools/list, tools/call",
    );

    const encounterId = MINTED_FORM.exec(minted)?.[1];
    const rows = harness.store.rows();
    expect(rows.map((row) => row.method)).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
    expect(rows.every((row) => row.encounterId === encounterId)).toBe(true);
    expect(rows.slice(1).every((row) => row.headers.sessionId === "minted")).toBe(true);
  });

  it("says the declaration could not be joined when the id was not echoed", async () => {
    const harness = createHarness();
    const { lines } = await legacySequence(harness, () => undefined);

    expect(lines).toContain("Session id header: absent");
    expect(lines).toContain("Echoed session id: no");
    expect(lines).toContain(
      "Declaration: not joined, because the client sent no Mcp-Session-Id: the probe sends one only once it has stored the initialize, and the client must send it back",
    );
    expect(lines.some((line) => line.startsWith("Negotiated version"))).toBe(false);
    const call = harness.store.rows().at(-1);
    expect(call).toMatchObject({ method: "tools/call", encounterId: null });
    expect(call?.headers.sessionId).toBe("absent");
  });

  it("records a session id it did not mint as foreign and never keeps its value", async () => {
    const harness = createHarness();
    const { lines } = await legacySequence(harness, () => "abc123");

    expect(lines).toContain("Session id header: present, not minted by the probe");
    expect(lines).toContain(
      "Declaration: not joined, because the Mcp-Session-Id the client sent was not minted by the probe",
    );
    const call = harness.store.rows().at(-1);
    expect(call).toMatchObject({ encounterId: null, headers: { sessionId: "foreign" } });
    expect(serialisedStore(harness.store)).not.toContain("abc123");
  });

  it("treats a well-formed id that another key signed as foreign", async () => {
    const other = createHarness();
    const otherKey = {
      ALLOWED_ORIGIN_HOSTNAMES: [],
      SESSION_ID_KEY: "k".repeat(40),
    } as unknown as Env;
    const response = await other.serveWith(legacyInitialize(), otherKey);
    await response.text();
    const forged = response.headers.get("mcp-session-id");
    expect(forged).toMatch(MINTED_FORM);
    const harness = createHarness();
    await harness.serve(legacyRequest("tools/list", {}, { sessionId: forged ?? "" }));
    await harness.settle();
    expect(harness.store.rows()[0]?.headers.sessionId).toBe("foreign");
    expect(serialisedStore(harness.store)).not.toContain((forged ?? "").slice(1, 32));
  });

  it("says so when the id is minted but no initialize row is stored for it", async () => {
    const minting = createHarness();
    const minted = await initialize(minting);
    // Same key, another store: as when the initialize went to another isolate.
    const harness = createHarness();
    const lines = await toolText(
      await harness.serve(legacyRequest("tools/call", DESCRIBE, { sessionId: minted ?? "" })),
    );

    expect(lines).toContain("Echoed session id: yes");
    expect(lines).toContain(
      "Declaration: not joined, because the probe has no initialize request stored for this session",
    );
  });

  it("reads the negotiated version from the SSE reply of initialize", async () => {
    const harness = createHarness();
    const response = await harness.serve(legacyInitialize());
    expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/);
    await response.text();
    await harness.settle();
    expect(harness.store.rows()[0]?.reply.negotiatedRevision).toBe("2025-06-18");
  });

  it("stores the raw capabilities of a 2025-11-25 initialize, elicitation: {} included", async () => {
    const harness = createHarness();
    await (
      await harness.serve(legacyInitialize({ elicitation: {} }, { version: "2025-11-25" }))
    ).text();
    await harness.settle();
    expect(harness.store.rows()[0]).toMatchObject({
      protocolRevision: "2025-11-25",
      capabilities: { elicitation: {} },
      capabilitiesStoredAs: "whole",
    });
  });
});

describe("no session id is minted", () => {
  it("on an initialize answered with a JSON-RPC error", async () => {
    const harness = createHarness();
    const response = await harness.serve(legacyRequest("initialize", undefined));
    await response.text();
    await harness.settle();
    expect(response.headers.has("mcp-session-id")).toBe(false);
    expect(harness.store.rows()[0]?.encounterId).toBeNull();
  });

  it("on a 406", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      legacyInitialize(undefined, { accept: "application/json" }),
    );
    await harness.settle();
    expect(response.status).toBe(406);
    expect(response.headers.has("mcp-session-id")).toBe(false);
  });

  it("when the probe has no signing key, and every echoed id is foreign", async () => {
    const harness = createHarness();
    const withKey = createHarness();
    const minted = await initialize(withKey);
    const noKey = { ALLOWED_ORIGIN_HOSTNAMES: [] } as unknown as Env;

    const response = await harness.serveWith(legacyInitialize(), noKey);
    await response.text();
    await harness.serveWith(legacyRequest("tools/list", {}, { sessionId: minted ?? "" }), noKey);
    await harness.settle();

    expect(response.headers.has("mcp-session-id")).toBe(false);
    expect(harness.store.rows().map((row) => row.headers.sessionId)).toEqual(["absent", "foreign"]);
  });
});

describe("406 on a legacy POST", () => {
  it("records that Accept did not list text/event-stream", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      legacyRequest("tools/list", {}, { accept: "application/json" }),
    );
    await harness.settle();
    expect(response.status).toBe(406);
    expect(harness.store.rows()[0]).toMatchObject({
      accept: "json",
      reply: { status: 406, errorCode: -32000 },
    });
  });
});

describe("GET and DELETE", () => {
  it.each([
    ["GET", { accept: "text/event-stream" }, "sse"],
    ["DELETE", {}, "neither"],
  ] as const)(
    "a %s echoing a minted id is answered 405 and becomes a new row of the encounter",
    async (method, headers, accept) => {
      const harness = createHarness();
      const minted = await initialize(harness);
      const before = JSON.stringify(harness.store.rows());

      const response = await harness.serve(
        bareRequest(method, { ...headers, "mcp-session-id": minted ?? "" }),
      );
      await harness.settle();

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      const rows = harness.store.rows();
      expect(rows).toHaveLength(2);
      expect(JSON.stringify(rows.slice(0, 1))).toBe(before);
      expect(rows[1]).toMatchObject({
        httpMethod: method,
        accept,
        method: null,
        encounterId: MINTED_FORM.exec(minted ?? "")?.[1],
        headers: { sessionId: "minted" },
        shapeId: null,
        reply: { status: 405, errorCode: -32000 },
      });
    },
  );

  it("a GET with no session id is still a row, joined to nothing", async () => {
    const harness = createHarness();
    await harness.serve(bareRequest("GET", { accept: "text/event-stream" }));
    await harness.settle();
    expect(harness.store.rows()[0]).toMatchObject({
      httpMethod: "GET",
      encounterId: null,
      headers: { sessionId: "absent" },
    });
  });

  it("shows a GET in the method sequence of its encounter", async () => {
    const harness = createHarness();
    const minted = (await initialize(harness)) ?? "";
    await harness.serve(bareRequest("GET", { "mcp-session-id": minted }));
    await harness.settle();
    const lines = await toolText(
      await harness.serve(legacyRequest("tools/call", DESCRIBE, { sessionId: minted })),
    );
    expect(lines).toContain("Method sequence: initialize, GET, tools/call");
    expect(lines).toContain("Sent notifications/initialized: no");
  });

  it("other methods are answered 405 and recorded nowhere", async () => {
    const harness = createHarness();
    const response = await harness.serve(bareRequest("PUT"));
    await harness.settle();
    expect(response.status).toBe(405);
    expect(harness.store.rows()).toHaveLength(0);
  });
});

describe("rows are only ever inserted", () => {
  it("the store is only asked to add and read, and no earlier row changes", async () => {
    const inner = createInMemoryStore();
    const calls: string[] = [];
    const store = new Proxy(inner as ObservationStore, {
      get(target, property, receiver) {
        calls.push(String(property));
        return Reflect.get(target, property, receiver);
      },
    });
    const harness = createHarness({ store });
    const minted = (await initialize(harness)) ?? "";
    const snapshots: string[] = [];
    for (const request of [
      legacyRequest("notifications/initialized", undefined, { sessionId: minted }, null),
      bareRequest("GET", { "mcp-session-id": minted }),
      bareRequest("DELETE", { "mcp-session-id": minted }),
      legacyRequest("tools/call", DESCRIBE, { sessionId: minted }),
    ]) {
      snapshots.push(JSON.stringify(inner.rows()));
      await (await harness.serve(request)).text();
      await harness.settle();
    }

    expect(new Set(calls)).toEqual(new Set(["add", "getEncounter"]));
    const final = inner.rows() as Observation[];
    for (const snapshot of snapshots) {
      const earlier = JSON.parse(snapshot) as Observation[];
      expect(final.slice(0, earlier.length)).toEqual(earlier);
    }
  });
});

describe("review findings", () => {
  it("keeps the minting initialize as the declaration when a failed initialize echoes the id", async () => {
    const harness = createHarness();
    const minted = (await initialize(harness)) ?? "";
    await (
      await harness.serve(legacyRequest("initialize", undefined, { sessionId: minted }))
    ).text();
    await harness.settle();
    const lines = await toolText(
      await harness.serve(legacyRequest("tools/call", DESCRIBE, { sessionId: minted })),
    );
    expect(lines).toContain("Negotiated version: 2025-06-18");
    expect(lines).toContain("Declared client name: legacy-client");
    expect(lines).toContain("Method sequence: initialize, initialize, tools/call");
  });

  it("never joins requests that carry no minted id to each other", async () => {
    const harness = createHarness();
    const noKey = { ALLOWED_ORIGIN_HOSTNAMES: [] } as unknown as Env;
    // Answered with an InitializeResult, but with no key nothing is minted,
    // so the row has no encounter id.
    await (await harness.serveWith(legacyInitialize(), noKey)).text();
    await harness.settle();
    const lines = await toolText(await harness.serve(legacyRequest("tools/call", DESCRIBE)));
    expect(lines).toContain(
      "Declaration: not joined, because the client sent no Mcp-Session-Id: the probe sends one only once it has stored the initialize, and the client must send it back",
    );
  });

  it("keeps two sessions in one store apart", async () => {
    const harness = createHarness();
    const first = (await initialize(harness)) ?? "";
    const second = (await initialize(harness)) ?? "";
    await (await harness.serve(legacyRequest("tools/list", {}, { sessionId: first }))).text();
    await harness.settle();
    const lines = await toolText(
      await harness.serve(legacyRequest("tools/call", DESCRIBE, { sessionId: second })),
    );
    expect(lines).toContain("Method sequence: initialize, tools/call");
  });

  it("adds no session lines to a modern tools/call, and mints nothing on a modern request", async () => {
    const harness = createHarness();
    const response = await harness.serve(describeObservationCall());
    expect(response.headers.has("mcp-session-id")).toBe(false);
    const text = (await toolText(response)).join("\n");
    expect(text).not.toContain("Echoed session id");
    expect(text).not.toContain("Declaration:");
  });

  it("exposes the minted id to a browser client from an allowed Origin", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      legacyInitialize(undefined, { headers: { origin: "http://localhost:6274" } }),
    );
    await response.text();
    expect(response.headers.get("mcp-session-id")).toMatch(MINTED_FORM);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:6274");
    expect(response.headers.get("access-control-expose-headers")).toBe(
      "mcp-session-id, retry-after",
    );
  });

  it.each(["GET", "DELETE"])(
    "refuses a %s from a disallowed Origin with 403 and records nothing",
    async (method) => {
      const harness = createHarness();
      const response = await harness.serve(bareRequest(method, { origin: "https://evil.example" }));
      await harness.settle();
      expect(response.status).toBe(403);
      expect(harness.store.rows()).toHaveLength(0);
    },
  );

  it("still serves the call, unjoined, when the store cannot be read, and logs the error class only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const inner = createInMemoryStore();
    const harness = createHarness({
      store: {
        add: (row) => inner.add(row),
        getEncounter: () => Promise.reject(new RangeError("row text that must not be logged")),
      },
    });
    const minted = (await initialize(harness)) ?? "";
    const lines = await toolText(
      await harness.serve(legacyRequest("tools/call", DESCRIBE, { sessionId: minted })),
    );
    expect(lines).toContain(
      "Declaration: not joined, because the probe could not read this session's stored requests",
    );
    expect(warn.mock.calls).toEqual([[JSON.stringify({ storeError: "RangeError" })]]);
    warn.mockRestore();
  });

  it("sends the minted id only once the initialize row is written", async () => {
    let release = () => {};
    const written = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = createInMemoryStore();
    const harness = createHarness({
      store: {
        add: async (row) => {
          await written;
          return inner.add(row);
        },
        getEncounter: (id) => inner.getEncounter(id),
      },
    });
    let answered = false;
    const pending = harness.serve(legacyInitialize()).then((response) => {
      answered = true;
      return response;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).toBe(false);
    release();
    const response = await pending;
    expect(response.headers.get("mcp-session-id")).toMatch(MINTED_FORM);
    expect(inner.rows()).toHaveLength(1);
  });
});

describe("only a legacy initialize is minted", () => {
  it.each([
    ["a modern tools/call", () => describeObservationCall()],
    ["a legacy tools/list", () => legacyRequest("tools/list", {})],
  ])("not %s, even when the reply looks like an InitializeResult", async (_name, request) => {
    const initializeResult = `event: message\ndata: ${JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: LEGACY_VERSION,
        capabilities: {},
        serverInfo: { name: "s", version: "1" },
      },
    })}\n\n`;
    const harness = createHarness({
      createHandler: () => ({
        fetch: async () =>
          new Response(initializeResult, { headers: { "content-type": "text/event-stream" } }),
      }),
    });
    const response = await harness.serve(request());
    await response.text();
    expect(response.headers.has("mcp-session-id")).toBe(false);
  });
});

describe("CodeRabbit findings", () => {
  it("sends no session id when the initialize row could not be written, and does not write it twice", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let adds = 0;
    const harness = createHarness({
      store: {
        add: async () => {
          adds += 1;
          throw new RangeError("store down");
        },
        getEncounter: async () => [],
      },
    });
    const response = await harness.serve(legacyInitialize());
    const [message] = (await messagesOf(response)) as [{ result: { protocolVersion: string } }];
    await harness.settle();

    expect(message.result.protocolVersion).toBe(LEGACY_VERSION);
    expect(response.headers.has("mcp-session-id")).toBe(false);
    expect(adds).toBe(1);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ storeError: "RangeError" })]]);
    warn.mockRestore();
  });
});
