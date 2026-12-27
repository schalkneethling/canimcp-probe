/**
 * Every `clientInfo_name` and `id` in canimcp's data/clients, read at commit
 * 0f59f75 of blues/canimcp. These names are already public there, so a report
 * may publish them from a single reporter (pilot spec, section 5). When
 * canimcp adds a client, add its name and id here.
 */
export const KNOWN_CLIENT_NAMES: ReadonlySet<string> = new Set([
  "@librechat/api-client",
  "@n8n/n8n-nodes-langchain.mcpClientTool",
  "Alpic",
  "ChatGPT",
  "Cherry Studio",
  "Cline",
  "Codex",
  "Glama",
  "Jan-Streamable-Client",
  "JetBrains-IU-copilot-intellij",
  "JetBrains-JBC-copilot-intellij",
  "Kilo-Code",
  "Mistral",
  "Postman-Client",
  "Q-DEV-CLI",
  "Roo-Code",
  "Visual Studio Code",
  "Windsurf",
  "Xcode-copilot-xcode",
  "Zed",
  "alpic",
  "amp-mcp-client",
  "antigravity-client",
  "apify-mcp-client",
  "arcade",
  "azure-ai-foundry",
  "chatgpt",
  "cherry-studio",
  "claude-ai",
  "claude-code",
  "cline",
  "codex",
  "codex-mcp-client",
  "com.raycast.macos",
  "continue-cli-client",
  "crush",
  "cursor-vscode",
  "dust-mcp-client",
  "factory-cli",
  "gemini-cli-mcp-client",
  "gitguardian",
  "github-copilot-developer",
  "glama",
  "goose",
  "jan-streamable-client",
  "jetbrains-iu-copilot-intellij",
  "jetbrains-jbc-copilot-intellij",
  "kilo-code",
  "librechat-api-client",
  "lobehub-mcp-client",
  "make-app-mcp-client",
  "mcpx",
  "mistral",
  "n8n-n8n-nodes-langchain.mcpclienttool",
  "opencode",
  "postman-client",
  "q-dev-cli",
  "roo-code",
  "visual-studio-code",
  "windsurf",
  "windsurf-client",
  "xcode-copilot-xcode",
  "zed",
]);

/**
 * Extension ids a report may publish from a single reporter (Brandon's answer
 * 15 in blues/canimcp#32). Each was sent by a released client in the field
 * test (docs/findings/field-test-2026-12.md), and each is in the namespace the
 * MCP project reserves for itself, so none can name a person or a project.
 */
export const KNOWN_EXTENSION_IDS: ReadonlySet<string> = new Set([
  "io.modelcontextprotocol/events",
  "io.modelcontextprotocol/skills",
  "io.modelcontextprotocol/tasks",
  "io.modelcontextprotocol/ui",
]);

/** The keys below a key, each with the keys below it. */
export type SpecifiedKeys = { readonly [key: string]: SpecifiedKeys };

/**
 * Every key that a published MCP revision names below a client capability with a
 * fixed shape, read from `ClientCapabilities` in each schema/<revision>/schema.json
 * of modelcontextprotocol/modelcontextprotocol, 2024-11-05 to 2026-07-28. One
 * revision is enough, so a legacy client's keys are not withheld (question 17 in
 * blues/canimcp#32): 2026-07-28 no longer has `roots.listChanged` or `tasks`.
 * When a revision is published, add the keys it names.
 */
export const SPECIFIED_NESTED_KEYS: SpecifiedKeys = {
  roots: { listChanged: {} },
  sampling: { context: {}, tools: {} },
  elicitation: { form: {}, url: {} },
  tasks: {
    list: {},
    cancel: {},
    requests: { elicitation: { create: {} }, sampling: { createMessage: {} } },
  },
};
