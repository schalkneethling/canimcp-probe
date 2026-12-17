import { createMcpHandler, McpServer, type McpHttpHandler } from "@modelcontextprotocol/server";
import type { EncounterView } from "./encounter.ts";
import type { ObservedRequest } from "./observation.ts";
import { describeObservation } from "./tool-text.ts";

const TOOL_NAME = "describe_observation";

export type ProbeHandler = Pick<McpHttpHandler, "fetch">;

/**
 * The SDK handler for one request. It is built per request so the tool can
 * describe that request's observation without any state shared between
 * requests. The same factory serves both eras, as createMcpHandler asks ("Use
 * ONE factory for both legs", ADR-0001).
 *
 * Errors are reported by class name only, because SDK error messages can embed
 * client-supplied strings such as a method name or an Mcp-Name value
 * (ADR-0001, consequence 10).
 */
export function createSdkHandler(
  observed: ObservedRequest,
  forgetUrl: string,
  encounter: EncounterView | null = null,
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
        () => ({
          content: [{ type: "text", text: describeObservation(observed, forgetUrl, encounter) }],
          structuredContent: { ...observed },
        }),
      );
      return server;
    },
    { onerror: (error) => console.warn(JSON.stringify({ sdkError: error.name })) },
  );
}
