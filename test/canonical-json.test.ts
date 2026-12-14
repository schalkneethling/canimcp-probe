import { describe, expect, it } from "vite-plus/test";
import { canonicalJson } from "../src/canonical-json.ts";

describe("canonical JSON", () => {
  it("matches JSON.stringify apart from sorted keys", () => {
    const value = { b: [3, { z: null, a: "x\n" }], a: true, c: 1.5, "": {} };
    expect(canonicalJson(value)).toBe('{"":{},"a":true,"b":[3,{"a":"x\\n","z":null}],"c":1.5}');
    expect(JSON.parse(canonicalJson(value))).toEqual(value);
  });

  it("serialises empty containers and scalars", () => {
    expect(canonicalJson([])).toBe("[]");
    expect(canonicalJson({})).toBe("{}");
    expect(canonicalJson("s")).toBe('"s"');
    expect(canonicalJson(null)).toBe("null");
  });

  it("does not overflow the stack on deep nesting", () => {
    const deep = JSON.parse(`${"[".repeat(20_000)}${"]".repeat(20_000)}`);
    expect(canonicalJson(deep)).toHaveLength(40_000);
  });
});

describe("canonical JSON ordering", () => {
  it("sorts keys received in reverse order", () => {
    const letters = "zyxwvutsrqponmlkjihgfedcba".split("");
    const value = Object.fromEntries(letters.map((letter) => [letter, 0]));
    expect(Object.keys(JSON.parse(canonicalJson(value)))).toEqual([...letters].reverse());
  });
});
