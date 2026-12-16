import { describe, expect, it } from "vite-plus/test";
import { headerFactsOf } from "../src/header-facts.ts";
import { modernEnvelope } from "./helpers.ts";

const body = (method: string, params: Record<string, unknown> = {}) => ({
  jsonrpc: "2.0",
  id: 1,
  method,
  params: { ...params, _meta: modernEnvelope() },
});
const facts = (headers: Record<string, string>, message: unknown) =>
  headerFactsOf(new Headers(headers), message, "absent");

describe("header facts", () => {
  it("records an absent header as absent, with nothing compared", () => {
    expect(facts({}, body("tools/list")).method).toEqual({ present: false, matchesBody: null });
  });

  it("has nothing to compare when the body names no value", () => {
    expect(facts({ "mcp-method": "tools/list" }, {}).method).toEqual({
      present: true,
      matchesBody: null,
    });
  });

  it("compares the value Headers gives, which has no surrounding whitespace", () => {
    // The Fetch standard strips spaces and tabs around a header value, which is
    // what the SDK's stripHttpOws does too.
    expect(facts({ "mcp-method": " \ttools/list\t " }, body("tools/list")).method).toEqual({
      present: true,
      matchesBody: true,
    });
    expect(facts({ "mcp-method": "tools /list" }, body("tools/list")).method?.matchesBody).toBe(
      false,
    );
  });

  it("has nothing to compare when a method with a Mcp-Name source has no params", () => {
    expect(
      facts({ "mcp-name": "x" }, { jsonrpc: "2.0", id: 1, method: "tools/call" }).name,
    ).toEqual({
      present: true,
      matchesBody: null,
    });
  });

  it("never reads a params key called undefined", () => {
    expect(
      facts({ "mcp-name": "x" }, body("tools/list", { undefined: "x" })).name?.matchesBody,
    ).toBeNull();
  });

  it.each([
    ["prompts/get", { name: "greeting" }, "greeting"],
    ["resources/read", { uri: "file:///a" }, "file:///a"],
    ["tasks/get", { taskId: "t1" }, "t1"],
    ["tasks/update", { taskId: "t2" }, "t2"],
    ["tasks/cancel", { taskId: "t3" }, "t3"],
  ])("compares Mcp-Name with the field %s mirrors", (method, params, value) => {
    const message = body(method, params);
    expect(facts({ "mcp-name": value }, message).name).toEqual({
      present: true,
      matchesBody: true,
    });
    expect(facts({ "mcp-name": `${value}-other` }, message).name?.matchesBody).toBe(false);
  });

  it("has nothing to compare for a method with no Mcp-Name source", () => {
    expect(facts({ "mcp-name": "x" }, body("tools/list", { name: "x" })).name).toEqual({
      present: true,
      matchesBody: null,
    });
  });

  it.each([
    ["a malformed Base64 payload", "=?base64?abc?="],
    ["Base64 that is not UTF-8", "=?base64?/w==?="],
    ["Base64 padded in the middle", `=?base64?${btoa("ab")}${btoa("cd")}?=`],
    ["Base64 with a character outside the alphabet", "=?base64?YW*j?="],
    ["unpadded Base64 that atob would accept", "=?base64?YWJjZA?="],
  ])("never matches %s, as the SDK refuses it", (_name, header) => {
    expect(facts({ "mcp-name": header }, body("tools/call", { name: "abcd" })).name).toEqual({
      present: true,
      matchesBody: false,
    });
  });

  it("compares a value with only one half of the sentinel literally", () => {
    const value = "=?base64?YWJj";
    expect(
      facts({ "mcp-name": value }, body("tools/call", { name: value })).name?.matchesBody,
    ).toBe(true);
    const other = "YWJj?=";
    expect(
      facts({ "mcp-name": other }, body("tools/call", { name: other })).name?.matchesBody,
    ).toBe(true);
  });

  it("decodes a UTF-8 payload with a byte order mark as the SDK does", () => {
    // TextDecoder drops a leading BOM unless ignoreBOM is set, so a BOM followed by "a" decodes to "a".
    const header = `=?base64?${btoa("\xEF\xBB\xBFa")}?=`;
    expect(facts({ "mcp-name": header }, body("tools/call", { name: "a" })).name?.matchesBody).toBe(
      true,
    );
  });

  it("never matches Base64 that is not UTF-8, even against a replacement character", () => {
    expect(
      facts({ "mcp-name": "=?base64?/w==?=" }, body("tools/call", { name: "\uFFFD" })).name
        ?.matchesBody,
    ).toBe(false);
  });
});
