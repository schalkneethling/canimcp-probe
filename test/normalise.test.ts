import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vite-plus/test";
import {
  acceptPreference,
  capCapabilities,
  storeCapabilities,
  capString,
  CAPABILITIES_MAX_BYTES,
  declarationsOf,
  shapeIdOf,
} from "../src/normalise.ts";
import { modernEnvelope } from "./helpers.ts";

/** A tools/list body on the modern route whose envelope carries `capabilities`, or none when undefined. */
function modernRequestBody(capabilities: unknown) {
  const { [CLIENT_CAPABILITIES_META_KEY]: _default, ...meta } = modernEnvelope();
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {
      _meta:
        capabilities === undefined
          ? meta
          : { ...meta, [CLIENT_CAPABILITIES_META_KEY]: capabilities },
    },
  };
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * Capabilities of exactly `size` bytes, padded with keys under `sampling`,
 * because a key is stored as sent and a string is not. Each key is under 200
 * characters, so none is left out.
 */
function capabilitiesOfSize(size: number): Record<string, unknown> {
  const filler: Record<string, true> = {};
  const remaining = () => size - bytes({ sampling: { ...filler, "": true } });
  while (remaining() > 200) filler[`k${Object.keys(filler).length}`.padEnd(190, "-")] = true;
  return { sampling: { ...filler, ["a".repeat(remaining())]: true } };
}

describe("caps", () => {
  it("keeps a string of 200 characters and truncates one of 201", () => {
    expect(capString("a".repeat(200))).toBe("a".repeat(200));
    expect(capString("a".repeat(201))).toEqual({ _truncated: true });
  });

  it("counts characters, not UTF-16 code units", () => {
    // 200 emoji are 400 code units but 200 characters.
    expect(capString("😀".repeat(200))).toBe("😀".repeat(200));
  });

  it("keeps absent apart from empty", () => {
    expect(capString(undefined)).toBeNull();
    expect(capString("")).toBe("");
  });

  it("records only the type of a value that is not a string", () => {
    expect(capString(42)).toEqual({ _type: "number" });
    expect(capString({ secret: "x" })).toEqual({ _type: "object" });
  });

  it("keeps capabilities of exactly 8 KiB whole", () => {
    const capabilities = capabilitiesOfSize(CAPABILITIES_MAX_BYTES);
    expect(bytes(capabilities)).toBe(8192);
    expect(capCapabilities(capabilities)).toEqual(capabilities);
  });

  it("truncates a 201-character name and 8 KiB + 1 byte of capabilities", () => {
    const capabilities = { roots: {}, ...capabilitiesOfSize(CAPABILITIES_MAX_BYTES + 1 - 11) };
    expect(bytes(capabilities)).toBe(8193);

    const { clientInfo } = declarationsOf({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { _meta: modernEnvelope(capabilities, { name: "n".repeat(201), version: "1" }) },
    });
    expect(clientInfo?.name).toEqual({ _truncated: true });
    expect(capCapabilities(capabilities)).toEqual({
      _truncated: true,
      keys: ["roots", "sampling"],
      keys_complete: true,
    });
  });
});

describe("keys_complete", () => {
  it("leaves out a 201-character key and stops before the list passes 8 KiB", () => {
    const capabilities: Record<string, unknown> = {};
    const longKey = "L".repeat(201);
    capabilities[longKey] = {};
    const keys = Array.from({ length: 41 }, (_, index) => String(index).padStart(200, "k"));
    for (const key of keys) capabilities[key] = {};
    expect(bytes(capabilities)).toBeGreaterThan(CAPABILITIES_MAX_BYTES);

    const stored = capCapabilities(capabilities) as {
      _truncated: true;
      keys: string[];
      keys_complete: boolean;
    };

    expect(stored._truncated).toBe(true);
    expect(stored.keys).not.toContain(longKey);
    expect(stored.keys_complete).toBe(false);
    // The keys kept are the first ones received, in order.
    expect(stored.keys).toEqual(keys.slice(0, stored.keys.length));
    expect(bytes(stored)).toBeLessThanOrEqual(CAPABILITIES_MAX_BYTES);
    // One more key would have taken it over the cap.
    const withOneMore = { ...stored, keys: keys.slice(0, stored.keys.length + 1) };
    expect(bytes(withOneMore)).toBeGreaterThan(CAPABILITIES_MAX_BYTES);
  });
});

describe("clientInfo", () => {
  const request = (meta: Record<string, unknown>) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: { _meta: meta },
  });

  it("records a missing clientInfo as not supplied", () => {
    const { [CLIENT_INFO_META_KEY]: _clientInfo, ...meta } = modernEnvelope();
    expect(declarationsOf(request(meta)).clientInfo).toBeNull();
  });

  it("records clientInfo: {} as supplied with every field not supplied", () => {
    expect(declarationsOf(request(modernEnvelope({}, {}))).clientInfo).toEqual({
      name: null,
      version: null,
      title: null,
    });
  });

  it("reads a legacy initialize from its params", () => {
    const declarations = declarationsOf({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: { roots: {} },
        clientInfo: { name: "legacy-client", version: "0.1.0", title: "Legacy" },
      },
    });
    expect(declarations).toEqual({
      method: "initialize",
      protocolRevision: "2025-11-25",
      clientInfo: { name: "legacy-client", version: "0.1.0", title: "Legacy" },
      capabilities: { roots: {} },
      capabilitiesStoredAs: "whole",
    });
  });

  it("keeps nothing from a body that is not a JSON-RPC object", () => {
    expect(declarationsOf([{ method: "tools/list" }])).toEqual({
      method: null,
      protocolRevision: null,
      clientInfo: null,
      capabilities: null,
      capabilitiesStoredAs: null,
    });
  });
});

describe("shape id", () => {
  const shape = (capabilities: unknown) => ({
    era: "modern" as const,
    protocolRevision: "2026-07-28",
    clientInfo: { name: "c", version: "1", title: null },
    capabilities,
    capabilitiesStoredAs: "whole" as const,
  });

  it("ignores key order and changes with one key", async () => {
    const first = await shapeIdOf(shape({ roots: { listChanged: true }, sampling: {} }));
    const reordered = await shapeIdOf(shape({ sampling: {}, roots: { listChanged: true } }));
    const oneMore = await shapeIdOf(
      shape({ roots: { listChanged: true }, sampling: {}, elicitation: {} }),
    );

    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(reordered).toBe(first);
    expect(oneMore).not.toBe(first);
  });

  it("ignores the received order of a key list", async () => {
    const big = capabilitiesOfSize(CAPABILITIES_MAX_BYTES)["sampling"];
    const forward = declarationsOf(modernRequestBody({ sampling: big, roots: {} }));
    const reversed = declarationsOf(modernRequestBody({ roots: {}, sampling: big }));

    // Stored in the order received, as the pilot spec says.
    expect(forward.capabilities).toEqual({
      _truncated: true,
      keys: ["sampling", "roots"],
      keys_complete: true,
    });
    expect(reversed.capabilities).toEqual({
      _truncated: true,
      keys: ["roots", "sampling"],
      keys_complete: true,
    });
    const era = "modern" as const;
    expect(await shapeIdOf({ ...reversed, era })).toBe(await shapeIdOf({ ...forward, era }));
  });

  it("ignores key order inside nested objects", async () => {
    const first = await shapeIdOf(shape({ elicitation: { form: {}, url: {} } }));
    const reordered = await shapeIdOf(shape({ elicitation: { url: {}, form: {} } }));
    expect(reordered).toBe(first);
  });
});

describe("accept preference", () => {
  it.each([
    [null, "neither"],
    ["application/json", "json"],
    ["text/event-stream", "sse"],
    ["application/json, text/event-stream", "both"],
    ["TEXT/EVENT-STREAM;q=0.9, application/json", "both"],
    ["*/*", "neither"],
    ["text/plain", "neither"],
  ])("reduces %s to %s", (header, preference) => {
    expect(acceptPreference(header)).toBe(preference);
  });
});

describe("normalise edge cases", () => {
  it("stores JSON null as not supplied", () => {
    expect(capString(null)).toBeNull();
    expect(capCapabilities(null)).toBeNull();
    const declarations = declarationsOf({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { _meta: { ...modernEnvelope(), "io.modelcontextprotocol/clientInfo": null } },
    });
    expect(declarations.clientInfo).toBeNull();
  });

  it("keeps nothing from a null body or an initialize without params", () => {
    const empty = {
      method: null,
      protocolRevision: null,
      clientInfo: null,
      capabilities: null,
      capabilitiesStoredAs: null,
    };
    expect(declarationsOf(null)).toEqual(empty);
    expect(declarationsOf({ jsonrpc: "2.0", id: 1, method: "initialize" })).toEqual({
      ...empty,
      method: "initialize",
    });
  });

  it("computes the shape id as the first 16 hex characters of SHA-256 over canonical JSON", async () => {
    const { createHash } = await import("node:crypto");
    const shape = {
      era: "legacy" as const,
      protocolRevision: "2025-06-18",
      clientInfo: null,
      capabilities: { b: 1, a: 2 },
      capabilitiesStoredAs: "whole" as const,
    };
    const expected = createHash("sha256")
      .update(
        '{"capabilities":{"a":2,"b":1},"clientInfo":null,"era":"legacy","protocolRevision":"2025-06-18"}',
      )
      .digest("hex")
      .slice(0, 16);
    expect(await shapeIdOf(shape)).toBe(expected);
  });
});

describe("capabilities cap boundary", () => {
  // The stored value is {"_truncated":true,"keys":[…],"keys_complete":false}.
  const storedSize = (keys: string[], complete: boolean) =>
    bytes({ _truncated: true, keys, keys_complete: complete });

  /** Ten short keys and one long last key sized so the stored value is `target` bytes. */
  function keysFor(target: number): string[] {
    const keys = Array.from({ length: 10 }, (_, index) => `k${index}`);
    const withEmpty = storedSize([...keys, ""], false);
    // The filler counts as characters too, so it stays under the 200-character key limit
    // only when split across many keys; use several long keys instead.
    const fillers: string[] = [];
    let remaining = target - withEmpty;
    while (remaining > 200) {
      fillers.push(`f${fillers.length}`.padEnd(150, "f"));
      remaining = target - storedSize([...keys, ...fillers, ""], false);
    }
    return [...keys, ...fillers, "z".padEnd(remaining, "z")];
  }

  /** Capabilities that hold `keys` plus one more key, so the whole object is over 8 KiB. */
  const overCap = (keys: string[]) =>
    Object.fromEntries(
      [...keys, "overflow".padEnd(150, "o")].map((key) => [key, { pad: "p".repeat(40) }]),
    );

  it("keeps a key that brings the stored value to exactly 8 KiB", () => {
    const keys = keysFor(CAPABILITIES_MAX_BYTES);
    expect(storedSize(keys, false)).toBe(CAPABILITIES_MAX_BYTES);
    const stored = capCapabilities(overCap(keys)) as { keys: string[]; keys_complete: boolean };
    expect(stored.keys).toEqual(keys);
    expect(stored.keys_complete).toBe(false);
  });

  it("leaves out a key that would bring it to 8 KiB + 1 byte", () => {
    const keys = keysFor(CAPABILITIES_MAX_BYTES + 1);
    expect(storedSize(keys, false)).toBe(CAPABILITIES_MAX_BYTES + 1);
    const stored = capCapabilities(overCap(keys)) as { keys: string[] };
    expect(stored.keys).toEqual(keys.slice(0, -1));
    expect(bytes(stored)).toBeLessThanOrEqual(CAPABILITIES_MAX_BYTES);
  });
});

describe("capabilities form", () => {
  it.each([
    ["absent", undefined, null],
    ["not an object", "free text", "type-only"],
    ["within the cap", { roots: {} }, "whole"],
    [
      "shaped like the key list but within the cap",
      { _truncated: true, keys: ["a"], keys_complete: true },
      "whole",
    ],
    ["over the cap", capabilitiesOfSize(CAPABILITIES_MAX_BYTES + 1), "key-list"],
  ])("records capabilities %s", (_name, capabilities, form) => {
    expect(declarationsOf(modernRequestBody(capabilities)).capabilitiesStoredAs).toBe(form);
  });
});

describe("strings inside capabilities", () => {
  it("stores a string of any length under a defined key as its type, at any depth", () => {
    const long = "p".repeat(201);
    const capabilities = {
      roots: { listChanged: true },
      sampling: { context: { path: long, kept: "short", list: [long, "ok", 3] } },
    };
    expect(storeCapabilities(capabilities)).toEqual({
      capabilities: {
        roots: { listChanged: true },
        sampling: {
          context: {
            path: "string",
            kept: "string",
            list: ["string", "string", "number"],
          },
        },
      },
      capabilitiesStoredAs: "whole",
    });
  });

  it("keeps key order, and a key named __proto__ as an ordinary key", () => {
    const capabilities = JSON.parse('{"sampling":{"__proto__":{"x":"y"}},"roots":{}}') as Record<
      string,
      unknown
    >;
    const stored = capCapabilities(capabilities) as Record<string, Record<string, unknown>>;
    expect(Object.keys(stored)).toEqual(["sampling", "roots"]);
    expect(Object.hasOwn(stored["sampling"] ?? {}, "__proto__")).toBe(true);
    expect(JSON.stringify(stored)).toBe('{"sampling":{"__proto__":{"x":"string"}},"roots":{}}');
  });

  it("reduces strings before measuring, so one long string no longer forces a key list", () => {
    const capabilities = { roots: {}, sampling: { blob: "x".repeat(CAPABILITIES_MAX_BYTES) } };
    expect(storeCapabilities(capabilities)).toEqual({
      capabilities: { roots: {}, sampling: { blob: "string" } },
      capabilitiesStoredAs: "whole",
    });
  });
});

describe("values under capability keys the specification does not define", () => {
  const values = {
    "io.example/ui": {
      path: "/Users/alice/acme",
      port: 8080,
      on: true,
      x: null,
      list: ["a", 1],
    },
  };
  const types = {
    "io.example/ui": {
      path: "string",
      port: "number",
      on: "boolean",
      x: "null",
      list: ["string", "number"],
    },
  };

  it("keeps only each value's type under extensions", () => {
    expect(storeCapabilities({ extensions: values })).toEqual({
      capabilities: { extensions: types },
      capabilitiesStoredAs: "whole",
    });
  });

  it.each(["experimental", "vendorThing"])("reduces %s the same way", (key) => {
    expect(capCapabilities({ [key]: values })).toEqual({ [key]: types });
  });

  it("reduces a value that sits directly under an undefined key, arrays too", () => {
    expect(capCapabilities({ vendorFlag: "on", vendorCount: 2, vendorList: ["a", 1] })).toEqual({
      vendorFlag: "string",
      vendorCount: "number",
      vendorList: ["string", "number"],
    });
  });

  it("leaves out a key over 200 characters at any depth and keeps one of 200", () => {
    const long = "k".repeat(201);
    const exact = "k".repeat(200);
    const capabilities = {
      [long]: {},
      [exact]: {},
      extensions: { [long]: "x", [exact]: { [long]: 1, kept: true } },
      sampling: { [long]: "x", note: "kept" },
    };
    expect(storeCapabilities(capabilities)).toEqual({
      capabilities: {
        [exact]: {},
        extensions: { [exact]: { kept: "boolean" } },
        sampling: { note: "string" },
      },
      capabilitiesStoredAs: "whole",
    });
  });

  it("keeps an empty array or object empty", () => {
    expect(capCapabilities({ extensions: { list: [], map: {} }, vendorList: [] })).toEqual({
      extensions: { list: [], map: {} },
      vendorList: [],
    });
  });

  it("keeps booleans, nulls and nesting under the keys the specification defines", () => {
    const defined = {
      roots: { listChanged: true, other: null },
      elicitation: { form: { applyDefaults: true }, url: {} },
      sampling: { context: {}, tools: [false] },
      tasks: { list: {}, requests: { sampling: { createMessage: {} } } },
    };
    expect(storeCapabilities(defined)).toEqual({
      capabilities: defined,
      capabilitiesStoredAs: "whole",
    });
  });

  it.each(["roots", "sampling", "elicitation", "tasks"])(
    "reduces strings and numbers to their types under %s",
    (key) => {
      const sent = { listChanged: true, note: "/Users/alice/acme", context: { budget: 3 } };
      expect(capCapabilities({ [key]: sent })).toEqual({
        [key]: { listChanged: true, note: "string", context: { budget: "number" } },
      });
    },
  );

  it.each(["roots", "sampling", "elicitation", "tasks"])(
    "reduces a string that stands in for the whole of %s",
    (key) => {
      expect(capCapabilities({ [key]: "/Users/alice/acme" })).toEqual({ [key]: "string" });
    },
  );

  it("measures the typed form, so a long value no longer forces a key list", () => {
    const blob = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [`k${index}`, "v".repeat(150)]),
    );
    expect(bytes({ extensions: blob })).toBeGreaterThan(CAPABILITIES_MAX_BYTES);
    const stored = storeCapabilities({ extensions: blob });
    expect(stored.capabilitiesStoredAs).toBe("whole");
    expect(JSON.stringify(stored.capabilities)).not.toContain("vvv");
  });

  it("keeps a top-level key named __proto__ as an ordinary key", () => {
    const capabilities = JSON.parse('{"__proto__":"x"}') as Record<string, unknown>;
    expect(JSON.stringify(capCapabilities(capabilities))).toBe('{"__proto__":"string"}');
  });

  it("keeps a key named __proto__ under an undefined key as an ordinary key", () => {
    const capabilities = JSON.parse('{"extensions":{"__proto__":{"x":"y"}}}') as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(capCapabilities(capabilities))).toBe(
      '{"extensions":{"__proto__":{"x":"string"}}}',
    );
  });
});
