# Field test with released MCP clients, December 2026

Issue: schalkneethling/canimcp-probe#2. The issue names this file `field-test-2026-10.md`, but the runs happen in December 2026, so the file carries that date.

**Status: in progress.** Claude Code 2.1.333 has been run. Every cell that still reads `TODO (owner run)` waits for a client the owner has not run yet, following [`field-test-runbook.md`](field-test-runbook.md).

## Summary

TODO (owner run)

## Method

Each client ran against the scratch Worker from spike #1 on the owner's machine, started with `npx wrangler dev --local --var FIELD_LOG:1` from `spikes/issue-1` at commit `abcf5b9`. Every row below comes from `node scripts/field-summary.ts <log> --canimcp <canimcp checkout>` run on that client's log, compared against canimcp at commit `1a5e80c`.

| Client | Version | Kind | Run date (UTC) | Log file |
| --- | --- | --- | --- | --- |
| Claude Code | 2.1.333 | command-line | 2026-12-12 | `.tmp/field-claude-code-2.1.333.log` |
| TODO (owner run): desktop client | TODO (owner run) | desktop | TODO (owner run) | TODO (owner run) |
| TODO (owner run): browser-based client | TODO (owner run) | browser-based | TODO (owner run) | TODO (owner run) |

The Claude Code log also holds one `OPTIONS` request from `curl/8.7.1`, which was the runbook's sanity check, not a client. It is left out of every table here.

## Findings table

One row per client and version. Write `absent` for a value the client did not send. Never leave a cell blank.

| Client and version | Protocol revision sent | Conveyed by | clientInfo as sent | Capabilities (verbatim) | server/discover first | GET stream opened | Session id echoed | notifications/initialized sent | DELETE sent | Accept | Origin | OPTIONS preflight first | Sent 2026-07-28 | Era(s) the probe saw | Fell back to legacy |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code 2.1.333 | 2026-07-28 | per-request `_meta`, and the `MCP-Protocol-Version` header | `{"name":"claude-code","title":"Claude Code","version":"2.1.333","description":"Anthropic's agentic coding tool","websiteUrl":"https://claude.com/claude-code"}` | `{"roots":{"listChanged":true},"elicitation":{"form":{},"url":{}},"extensions":{"io.modelcontextprotocol/tasks":{}}}` | yes | no | absent (no session id was minted) | no | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | yes | modern | no |
| TODO (owner run): desktop client | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) |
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

TODO (owner run): for each client that falls back or sends an unsupported revision, the ordered request table with timestamps to the second, and whether the gaps fit inside the 60-second correlation window.

## Origin and OPTIONS

TODO (owner run): the `Origin` value each browser-based client sent, or `absent`, and whether an `OPTIONS` preflight came first.

## Proxy identity

TODO (owner run): the `clientInfo` name the probe saw when `mcp-remote` forwarded for another client, and whether it was the proxy's or the end client's.

## Identity cases

### SDK default names

TODO (owner run)

### The same client at two versions

TODO (owner run)

## Dual-era blind spot

Claude Code 2.1.333 stayed modern from its first request: it never sent a legacy `initialize`. This run cannot show whether it would fall back to `initialize` against a legacy-only server, because the probe answered `server/discover`. If it can fall back, it is a dual-era client whose legacy declaration the probe never sees.

TODO (owner run): the other clients.

## clientInfo names

### Names that do not match a canimcp client (input for an alias table)

`claude-code` matched canimcp's `claude-code` record by its exact `clientInfo_name`, so it needs no alias.

TODO (owner run): the other clients.

### Names the owner agrees may appear in the sample report

TODO (owner run)

## Commands run and manual steps

Each entry is noted as run once.

| Step | Command or action | Run |
| --- | --- | --- |
| Start the Worker for Claude Code | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-claude-code-2.1.333.log` | once |
| Sanity check | `curl -s -o /dev/null -X OPTIONS http://localhost:8787/mcp -H "origin: https://check.example.test"` | once |
| Connect Claude Code and call the tool | Claude Code 2.1.333 added as an HTTP server at `http://localhost:8787/mcp` as the runbook's Claude Code section describes, then asked to call `spike_echo` | once |
| Summarise | `node scripts/field-summary.ts .tmp/field-claude-code-2.1.333.log --canimcp <canimcp checkout>` | once |

TODO (owner run): the other clients.
