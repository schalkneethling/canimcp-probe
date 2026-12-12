# Field test with released MCP clients, December 2026

Issue: schalkneethling/canimcp-probe#2. The issue names this file `field-test-2026-10.md`, but the runs happen in December 2026, so the file carries that date.

**Status: in progress.** Claude Code 2.1.333 and Cursor 3.34.14 have been run. Every cell that still reads `TODO (owner run)` waits for a client the owner has not run yet, following [`field-test-runbook.md`](field-test-runbook.md).

## Summary

TODO (owner run)

## Method

Each client ran against the scratch Worker from spike #1 on the owner's machine, started with `npx wrangler dev --local --var FIELD_LOG:1` from `spikes/issue-1` at commit `abcf5b9`. Every row below comes from `node scripts/field-summary.ts <log> --canimcp <canimcp checkout>` run on that client's log, compared against canimcp at commit `1a5e80c`.

| Client | Version | Kind | Run date (UTC) | Log file |
| --- | --- | --- | --- | --- |
| Claude Code | 2.1.333 | command-line | 2026-12-12 | `.tmp/field-claude-code-2.1.333.log` |
| Cursor | 3.34.14 | desktop | 2026-12-12 | `.tmp/field-cursor-3.34.14.log` |
| TODO (owner run): browser-based client | TODO (owner run) | browser-based | TODO (owner run) | TODO (owner run) |

The Claude Code log also holds one `OPTIONS` request from `curl/8.7.1`, which was the runbook's sanity check, not a client. It is left out of every table here.

## Findings table

One row per client and version. Write `absent` for a value the client did not send. Never leave a cell blank.

| Client and version | Protocol revision sent | Conveyed by | clientInfo as sent | Capabilities (verbatim) | server/discover first | GET stream opened | Session id echoed | notifications/initialized sent | DELETE sent | Accept | Origin | OPTIONS preflight first | Sent 2026-07-28 | Era(s) the probe saw | Fell back to legacy |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code 2.1.333 | 2026-07-28 | per-request `_meta`, and the `MCP-Protocol-Version` header | `{"name":"claude-code","title":"Claude Code","version":"2.1.333","description":"Anthropic's agentic coding tool","websiteUrl":"https://claude.com/claude-code"}` | `{"roots":{"listChanged":true},"elicitation":{"form":{},"url":{}},"extensions":{"io.modelcontextprotocol/tasks":{}}}` | yes | no | absent (no session id was minted) | no | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | yes | modern | no |
| Cursor 3.34.14 | 2025-11-25 | `initialize`, and the `MCP-Protocol-Version` header on later requests | `{"name":"cursor-vscode","version":"1.0.0"}` | `{"elicitation":{"form":{}},"roots":{"listChanged":false},"extensions":{"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"]}}}` | no | yes (answered 405) | yes | yes | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | no | legacy | no |
| TODO (owner run): browser-based client | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) |

## Version 2026-07-28 and server/discover

Claude Code 2.1.333 sent `2026-07-28`, and it called `server/discover` first. Modern traffic is therefore not untested in the wild: at least one released client sends it today.

| # | Time (UTC) | Since first | HTTP | MCP method | Version | Session id | Reply |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-12T12:25:21Z | +0 s | POST | server/discover | 2026-07-28 | absent | 200 |
| 2 | 2026-12-12T12:25:21Z | +0 s | POST | tools/list | 2026-07-28 | absent | 200 |
| 3 | 2026-12-12T12:26:21Z | +60 s | POST | server/discover | 2026-07-28 | absent | 200 |
| 4 | 2026-12-12T12:26:21Z | +60 s | POST | tools/list | 2026-07-28 | absent | 200 |
| 5 | 2026-12-12T12:26:59Z | +98 s | POST | tools/call | 2026-07-28 | absent | 200 |

Claude Code repeated `server/discover` and `tools/list` exactly 60 seconds after the first pair, before it called the tool. The log does not say why. A 60-second refresh of the server's description is one explanation, but one run cannot confirm it.

It never sent `initialize`, `notifications/initialized` or `DELETE`, opened no GET stream, and sent no `Mcp-Session-Id`. So on the modern path, `clientInfo` and the capabilities arrive in the `_meta` of every request, and the probe cannot use a session id to group a client's requests. The summary script grouped them by `User-Agent` (`claude-code/2.1.333 (cli)`) and `clientInfo` instead.

## Request order and timestamps

No client tested so far fell back or sent an unsupported revision, so no fallback sequence exists to check against the 60-second correlation window yet. Cursor 3.34.14 went straight to the legacy path, and its sequence shows the timing a legacy client produces:

| # | Time (UTC) | Since first | HTTP | MCP method | Version | Session id | Reply |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-12T12:41:52Z | +0 s | POST | initialize | 2025-11-25 | minted by the probe | 200 |
| 2 | 2026-12-12T12:41:52Z | +0 s | POST | notifications/initialized | 2025-11-25 | echoed | 202 |
| 3 | 2026-12-12T12:41:52Z | +0 s | GET | absent | 2025-11-25 | echoed | 405 (-32000) |
| 4 | 2026-12-12T12:41:52Z | +0 s | POST | tools/list | 2025-11-25 | echoed | 200 |
| 5 | 2026-12-12T12:42:06Z | +14 s | POST | tools/call | 2025-11-25 | echoed | 200 |

Cursor tried to open a GET stream straight after `notifications/initialized`. The SDK answered 405, and Cursor carried on without it. It sent no `DELETE` before the log ended, so the session was still open when the run stopped.

TODO (owner run): a client that falls back, if any tested client does.

## Origin and OPTIONS

TODO (owner run): the `Origin` value each browser-based client sent, or `absent`, and whether an `OPTIONS` preflight came first.

## Proxy identity

TODO (owner run): the `clientInfo` name the probe saw when `mcp-remote` forwarded for another client, and whether it was the proxy's or the end client's.

## Identity cases

### SDK default names

No tested client sent an SDK default name. Cursor 3.34.14 sent `clientInfo.version` `1.0.0`, which does not match its app version; the app version appears only in its `User-Agent`, `Cursor/3.34.14 (darwin arm64)`. So for Cursor, `clientInfo.version` cannot tell two app versions apart, and canimcp's history would need the `User-Agent` for that.

TODO (owner run): the browser-based client.

### The same client at two versions

TODO (owner run)

## Dual-era blind spot

Claude Code 2.1.333 stayed modern from its first request: it never sent a legacy `initialize`. This run cannot show whether it would fall back to `initialize` against a legacy-only server, because the probe answered `server/discover`. If it can fall back, it is a dual-era client whose legacy declaration the probe never sees.

Cursor 3.34.14 sent a legacy `initialize` with `2025-11-25` and never tried `server/discover`, so it is not dual-era against this probe. The probe sees its full legacy declaration.

TODO (owner run): the browser-based client.

## clientInfo names

### Names that do not match a canimcp client (input for an alias table)

`claude-code` and `cursor-vscode` matched canimcp's `claude-code` and `cursor-vscode` records by their exact `clientInfo_name`, so neither needs an alias.

TODO (owner run): the browser-based client.

### Names the owner agrees may appear in the sample report

The owner agreed on 2026-12-12 that Claude Code and Cursor may be named in the sample report.

TODO (owner run): the browser-based client.

## Commands run and manual steps

Each entry is noted as run once.

| Step | Command or action | Run |
| --- | --- | --- |
| Start the Worker for Claude Code | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-claude-code-2.1.333.log` | once |
| Sanity check | `curl -s -o /dev/null -X OPTIONS http://localhost:8787/mcp -H "origin: https://check.example.test"` | once |
| Connect Claude Code and call the tool | Claude Code 2.1.333 added as an HTTP server at `http://localhost:8787/mcp` as the runbook's Claude Code section describes, then asked to call `spike_echo` | once |
| Summarise | `node scripts/field-summary.ts .tmp/field-claude-code-2.1.333.log --canimcp <canimcp checkout>` | once |
| Start the Worker for Cursor | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-cursor-3.34.14.log` | once |
| Connect Cursor and call the tool | Cursor 3.34.14 given the `probe` server at `http://localhost:8787/mcp` in an `mcp.json`, as the runbook's Cursor section describes, then its agent asked to call `spike_echo` | once |
| Summarise | `node scripts/field-summary.ts .tmp/field-cursor-3.34.14.log --canimcp <canimcp checkout>` | once |

TODO (owner run): the other clients.
