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

/** Capabilities whose serialised size is exactly `size` bytes: {"x":"aaa…"}. */
/**
 * `{ x: [...] }` whose JSON is exactly `size` bytes. It is filled with short
 * strings, because a string over 200 characters would itself be capped.
 */
function capabilitiesOfSize(size: number): Record<string, unknown> {
  const filler: string[] = [];
  const remaining = () => size - bytes({ x: [...filler, ""] });
  while (remaining() > 200) filler.push("a".repeat(190));
  return { x: [...filler, "a".repeat(remaining())] };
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

  it("keeps capabilities of exactly 8 KiB verbatim", () => {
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
      keys: ["roots", "x"],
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
      capabilitiesStoredAs: "verbatim",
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
    capabilitiesStoredAs: "verbatim" as const,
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
    const big = capabilitiesOfSize(CAPABILITIES_MAX_BYTES)["x"];
    const forward = declarationsOf(modernRequestBody({ a: big, b: {} }));
    const reversed = declarationsOf(modernRequestBody({ b: {}, a: big }));

    // Stored in the order received, as the pilot spec says.
    expect(forward.capabilities).toEqual({
      _truncated: true,
      keys: ["a", "b"],
      keys_complete: true,
    });
    expect(reversed.capabilities).toEqual({
      _truncated: true,
      keys: ["b", "a"],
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
      capabilitiesStoredAs: "verbatim" as const,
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
    ["within the cap", { roots: {} }, "verbatim"],
    [
      "shaped like the key list but within the cap",
      { _truncated: true, keys: ["a"], keys_complete: true },
      "verbatim",
    ],
    ["over the cap", { a: capabilitiesOfSize(CAPABILITIES_MAX_BYTES + 1)["x"] }, "key-list"],
  ])("records capabilities %s", (_name, capabilities, form) => {
    expect(declarationsOf(modernRequestBody(capabilities)).capabilitiesStoredAs).toBe(form);
  });
});

describe("strings inside capabilities", () => {
  it("caps a long string at any depth, inside arrays too, and keeps the rest", () => {
    const long = "p".repeat(201);
    const capabilities = {
      roots: { listChanged: true },
      experimental: { vendor: { path: long, kept: "short", list: [long, "ok", 3] } },
    };
    expect(storeCapabilities(capabilities)).toEqual({
      capabilities: {
        roots: { listChanged: true },
        experimental: {
          vendor: {
            path: { _truncated: true },
            kept: "short",
            list: [{ _truncated: true }, "ok", 3],
          },
        },
      },
      capabilitiesStoredAs: "verbatim",
    });
  });

  it("keeps a string of exactly 200 characters, counted as code points", () => {
    const exact = "😀".repeat(200);
    expect(capCapabilities({ experimental: { note: exact } })).toEqual({
      experimental: { note: exact },
    });
  });

  it("keeps key order, and a key named __proto__ as an ordinary key", () => {
    const capabilities = JSON.parse('{"b":{"__proto__":{"x":"y"}},"a":{}}') as Record<
      string,
      unknown
    >;
    const stored = capCapabilities(capabilities) as Record<string, Record<string, unknown>>;
    expect(Object.keys(stored)).toEqual(["b", "a"]);
    expect(Object.hasOwn(stored["b"] ?? {}, "__proto__")).toBe(true);
    expect(JSON.stringify(stored)).toBe('{"b":{"__proto__":{"x":"y"}},"a":{}}');
  });

  it("caps strings before measuring, so one long string no longer forces a key list", () => {
    const capabilities = { roots: {}, experimental: { blob: "x".repeat(CAPABILITIES_MAX_BYTES) } };
    expect(storeCapabilities(capabilities)).toEqual({
      capabilities: { roots: {}, experimental: { blob: { _truncated: true } } },
      capabilitiesStoredAs: "verbatim",
    });
  });
});
