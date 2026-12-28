import { createMcpHandler, McpServer, type McpHttpHandler } from "@modelcontextprotocol/server";
import type { ObservedRequest } from "./observation.ts";
import {
  describeObservation,
  storageFacts,
  type RowStorage,
  type ToolTextContext,
} from "./tool-text.ts";

const TOOL_NAME = "describe_observation";

export type ProbeHandler = Pick<McpHttpHandler, "fetch">;

/** What the tool needs besides the request: the text's context, and a way to store the row. */
export type ToolContext = Omit<ToolTextContext, "storage"> & {
  /**
   * Stores this request's row and resolves to what became of it. The probe
   * makes sure it is written once, however often this is called.
   */
  storeRow: () => Promise<RowStorage>;
};

/**
 * The SDK handler for one request. It is built per request so the tool can
 * describe that request's observation without any state shared between
 * requests. The same factory serves both eras, as createMcpHandler asks ("Use
 * ONE factory for both legs", ADR-0001).
 *
 * Errors are reported by class and code only, because SDK error messages can embed
 * client-supplied strings such as a method name or an Mcp-Name value
 * (ADR-0001, consequence 10).
 */
export function createSdkHandler(
  observed: ObservedRequest,
  { storeRow, ...context }: ToolContext,
): ProbeHandler {
  return createMcpHandler(
    () => {
      const server = new McpServer({ name: "canimcp-probe", version: "0.0.0" });
      server.registerTool(
        TOOL_NAME,
        {
          title: "Describe this observation",
          description:
            "Reports what the probe saw in this request: the protocol revision, the clientInfo and capabilities the client declared, and the header and transport facts it recorded.",
          annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async () => {
          const outcome = { ...context, storage: await storeRow() };
          return {
            content: [{ type: "text", text: describeObservation(observed, outcome) }],
            // Some clients show this and not the text, so it says how to delete the row too.
            structuredContent: {
              ...observed,
              storage: storageFacts(observed.observationId, outcome),
            },
          };
        },
      );
      return server;
    },
    { onerror: (error) => console.warn(sdkErrorLine(error)) },
  );
}

/**
 * The log line for an SDK error: its class and JSON-RPC code, never its
 * message or data. A code that is not a number is dropped, because a string
 * could carry text a client sent.
 */
export function sdkErrorLine(error: Error & { code?: unknown }): string {
  const code = typeof error.code === "number" ? error.code : null;
  return JSON.stringify({ sdkError: error.name, code });
}
