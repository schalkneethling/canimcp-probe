import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ProtocolError } from "@modelcontextprotocol/server";
import { sdkErrorLine } from "../src/server.ts";
import { createHarness, messagesOf, modernRequest } from "./helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("server", () => {
  it("lists describe_observation with its title, description and annotations", async () => {
    const harness = createHarness();
    const [message] = (await messagesOf(await harness.serve(modernRequest("tools/list", {})))) as [
      { result: { tools: Record<string, unknown>[] } },
    ];

    expect(message.result.tools).toEqual([
      expect.objectContaining({
        name: "describe_observation",
        title: "Describe this observation",
        description: expect.stringMatching(/^Reports what the probe saw in this request/),
        annotations: { readOnlyHint: true, openWorldHint: false },
      }),
    ]);
  });

  it("names itself canimcp-probe in a legacy InitializeResult", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      new Request("https://probe.example.test/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "c", version: "1" },
          },
        }),
      }),
    );
    const [message] = (await messagesOf(response)) as [{ result: { serverInfo: unknown } }];
    expect(message.result.serverInfo).toEqual({ name: "canimcp-probe", version: "0.0.0" });
  });

  it("logs an SDK error raised while serving without its message", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness();
    const response = await harness.serve(
      modernRequest("tools/list", {}, { version: "1999-01-01-secret-client-text" }),
    );
    await response.text();
    await harness.settle();

    expect(warn).toHaveBeenCalled();
    for (const [line] of warn.mock.calls) {
      expect(JSON.parse(String(line))).toEqual({
        sdkError: expect.any(String),
        code: expect.anything(),
      });
      expect(String(line)).not.toContain("secret");
    }
  });

  it("logs an SDK error as its class and code, never its message", () => {
    const error = new ProtocolError(-32602, "Unknown tool: text-from-the-body", {
      sent: "text-from-the-body",
    });
    expect(JSON.parse(sdkErrorLine(error))).toEqual({ sdkError: "ProtocolError", code: -32602 });
  });

  it("logs a code only when it is a number, so a string code cannot carry text", () => {
    const error = Object.assign(new Error("message"), { code: "text-from-the-body" });
    expect(JSON.parse(sdkErrorLine(error))).toEqual({ sdkError: "Error", code: null });
  });
});
