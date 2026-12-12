# Field test with released MCP clients, December 2026

Issue: schalkneethling/canimcp-probe#2. The issue names this file `field-test-2026-10.md`, but the runs happen in December 2026, so the file carries that date.

**Status: complete.** The owner ran every client on 2026-12-12, following [`field-test-runbook.md`](field-test-runbook.md).

## Summary

No client switched eras against the probe, so no fallback sequence was seen. Claude Code 2.1.333 is modern: it sent `2026-07-28` in every request's `_meta`, called `server/discover` first, and never sent `initialize` or a session id. Cursor 3.34.14 and MCP Inspector 1.0.6 and 1.0.9 are legacy: they sent `initialize` with `2025-11-25` and never tried `server/discover`. MCP Inspector 2.19.0, the version that replaces v1, is dual-era: by default it behaves as a legacy client, and with `--protocol-era auto` it called `server/discover` and stayed modern, so the probe never saw its legacy declaration in that run. Modern traffic is therefore not untested in the wild.

Identity is less reliable than the per-client facts. `claude-code` and `cursor-vscode` match canimcp's records exactly, but MCP Inspector matches nothing under either of its names (`inspector-client` in v1, `mcp-inspector` in v2), and `mcp-remote` 0.18.3 renames the client it forwards (`cursor-vscode (via mcp-remote 0.18.3)`) and adds a connectivity check of its own (`mcp-remote-fallback-test`). Cursor 3.34.14 sent `clientInfo.version` `1.0.0`; if Cursor keeps that value across releases, only its `User-Agent` can tell two releases apart. Only one Cursor version was tested.

Browser traffic is nearly absent. The only released client found that calls a server from the browser itself is MCP Inspector v1 in Direct mode, which is deprecated. It sent an `OPTIONS` preflight with `Origin: http://localhost:6274`, and the probe's 405 stopped it there, so the probe must answer CORS preflight before any browser client can connect. Because the browser client never got past the preflight, the first acceptance criterion is only partly met for it: its `Origin` and preflight are recorded, but its `initialize`, `Accept` header and capabilities were never seen.

One design gap surfaced as well. The spike writes a field-log line only after it has read a reply to the end, so a request is missing from the field log when its reply stays open as a stream or when reading the reply fails. Both modern clients sent requests that wrangler's own access lines show arrived but that have no field-log line: Claude Code 2.1.333 twice and MCP Inspector 2.19.0 in `auto` mode once. For the Inspector request, its own message list shows a request left pending and the server's `notifications/subscriptions/acknowledged`, which points to a stream; for Claude Code's two, the log cannot tell a stream from a failed read. Either way, the real probe must record what a request declares when it arrives, not when the reply finishes.

## Method

Each client ran against the scratch Worker from spike #1 on the owner's machine, started with `npx wrangler dev --local --var FIELD_LOG:1` from `spikes/issue-1` at commit `abcf5b9`. Every row below was derived from `node scripts/field-summary.ts <log> --canimcp <canimcp checkout>` run on that client's log, compared against canimcp at commit `1a5e80c`, and then corrected by hand where the script's output was wrong or too terse:

- The `mcp-remote` log holds three script sequences; the row describes the one that carries Cursor's `clientInfo`, and the request tables under Proxy identity were assembled from the log by hand, because the script attached session-less GET requests to the wrong sequence and merged Cursor's two starts.
- For MCP Inspector 1.0.6 in Direct mode, the script at the time printed `legacy` as the era for its single `OPTIONS` request, `*/*` as the client's `Accept` (the preflight's, not the client's), and `absent` for "server/discover first". The row says `absent (only OPTIONS arrived)` for both and `no` for discover. The script now prints the same era and `Accept` values itself (see the review fixes in the same pull request).
- The script at the time printed `yes` for "GET stream opened" whenever a GET arrived, even when the probe answered 405. Every GET in these runs was answered 405, so no stream was opened; the rows say `attempted, not opened (answered 405)`, which is what the script now prints.
- Claude Code's request table below adds two requests that reached the Worker but have no field-log line, taken from wrangler's access lines.

| Client | Version | Kind | Run date (UTC) | Log file |
| --- | --- | --- | --- | --- |
| Claude Code | 2.1.333 | command-line | 2026-12-12 | `.tmp/field-claude-code-2.1.333.log` |
| Cursor | 3.34.14 | desktop | 2026-12-12 | `.tmp/field-cursor-3.34.14.log` |
| MCP Inspector, Direct mode | 1.0.6 | browser-based (Chrome) | 2026-12-12 | `.tmp/field-inspector-1.0.6.log` |
| MCP Inspector, Via Proxy mode | 1.0.6 | browser UI, Node.js proxy | 2026-12-12 | `.tmp/field-inspector-1.0.6-proxy.log` |
| `mcp-remote` in front of Cursor | 0.18.3, Cursor 3.34.14 | stdio-to-HTTP proxy | 2026-12-12 | `.tmp/field-mcp-remote-0.18.3-cursor.log` |
| MCP Inspector, Via Proxy mode | 1.0.9 | browser UI, Node.js proxy | 2026-12-12 | `.tmp/field-inspector-1.0.9-proxy.log` |
| MCP Inspector, default (`legacy`) era | 2.19.0 | browser UI, Node.js backend | 2026-12-12 | `.tmp/field-inspector-2.19.0-legacy.log` |
| MCP Inspector, `--protocol-era auto` | 2.19.0 | browser UI, Node.js backend | 2026-12-12 | `.tmp/field-inspector-2.19.0-auto.log` |

The Claude Code log also holds one `OPTIONS` request from `curl/8.7.1`, which was the runbook's sanity check, not a client. It is left out of every table here.

## Findings table

One row per client and version. Write `absent` for a value the client did not send. Never leave a cell blank.

| Client and version | Protocol revision sent | Conveyed by | clientInfo as sent | Capabilities (verbatim) | server/discover first | GET stream opened | Session id echoed | notifications/initialized sent | DELETE sent | Accept | Origin | OPTIONS preflight first | Sent 2026-07-28 | Era(s) the probe saw | Fell back to legacy |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code 2.1.333 | 2026-07-28 | per-request `_meta`, and the `MCP-Protocol-Version` header | `{"name":"claude-code","title":"Claude Code","version":"2.1.333","description":"Anthropic's agentic coding tool","websiteUrl":"https://claude.com/claude-code"}` | `{"roots":{"listChanged":true},"elicitation":{"form":{},"url":{}},"extensions":{"io.modelcontextprotocol/tasks":{}}}` | yes | no | absent (no session id was minted) | no | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | yes | modern | no |
| Cursor 3.34.14 | 2025-11-25 | `initialize`, and the `MCP-Protocol-Version` header on later requests | `{"name":"cursor-vscode","version":"1.0.0"}` | `{"elicitation":{"form":{}},"roots":{"listChanged":false},"extensions":{"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"]}}}` | no | attempted, not opened (answered 405) | yes | yes | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | no | legacy | no |
| MCP Inspector 1.0.6, Direct mode | absent | absent | absent | absent | no | no | absent (no session id was minted) | no | no | absent (only `OPTIONS` arrived) | `http://localhost:6274` | yes | no | absent (only `OPTIONS` arrived) | no |
| MCP Inspector 1.0.6, Via Proxy mode | 2025-11-25 | `initialize`, and the `MCP-Protocol-Version` header on later requests | `{"name":"inspector-client","version":"1.0.6"}` | `{"sampling":{},"elicitation":{"form":{},"url":{}},"roots":{"listChanged":true},"tasks":{"list":{},"cancel":{},"requests":{"sampling":{"createMessage":{}},"elicitation":{"create":{}}}}}` | no | attempted, not opened (answered 405) | yes | yes | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | no | legacy | no |
| MCP Inspector 1.0.9, Via Proxy mode | 2025-11-25 | `initialize`, and the `MCP-Protocol-Version` header on later requests | `{"name":"inspector-client","version":"1.0.9"}` | `{"sampling":{},"elicitation":{"form":{},"url":{}},"roots":{"listChanged":true},"tasks":{"list":{},"cancel":{},"requests":{"sampling":{"createMessage":{}},"elicitation":{"create":{}}}}}` | no | attempted, not opened (answered 405) | yes | yes | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | no | legacy | no |
| MCP Inspector 2.19.0, default (`legacy`) era | 2025-11-25 | `initialize`, and the `MCP-Protocol-Version` header on later requests | `{"name":"mcp-inspector","version":"2.19.0"}` | `{"sampling":{},"elicitation":{"form":{},"url":{}},"roots":{"listChanged":true},"tasks":{"list":{},"cancel":{},"requests":{"sampling":{"createMessage":{}},"elicitation":{"create":{}}}},"extensions":{"io.modelcontextprotocol/tasks":{},"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"],"elicitation":{}},"io.modelcontextprotocol/skills":{},"io.modelcontextprotocol/events":{}}}` | no | attempted, not opened (answered 405) | yes | yes | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | no | legacy | no |
| MCP Inspector 2.19.0, `--protocol-era auto` | 2026-07-28 | per-request `_meta`, and the `MCP-Protocol-Version` header | `{"name":"mcp-inspector","version":"2.19.0"}` | `{"sampling":{},"elicitation":{"form":{},"url":{}},"roots":{"listChanged":true},"tasks":{"list":{},"cancel":{},"requests":{"sampling":{"createMessage":{}},"elicitation":{"create":{}}}},"extensions":{"io.modelcontextprotocol/tasks":{},"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"],"elicitation":{}},"io.modelcontextprotocol/skills":{},"io.modelcontextprotocol/events":{}}}` | yes | no | absent (no session id was minted) | no | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | yes | modern | no |
| Cursor 3.34.14 through `mcp-remote` 0.18.3 | 2025-11-25 | `initialize`, and the `MCP-Protocol-Version` header on later requests | `{"name":"cursor-vscode (via mcp-remote 0.18.3)","version":"1.0.0"}` | `{"elicitation":{"form":{}},"roots":{"listChanged":false},"extensions":{"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"]}}}` | no | attempted, not opened (answered 405) | yes | yes | no | `application/json, text/event-stream` (JSON and SSE) | absent | no | no | legacy | no |

## Version 2026-07-28 and server/discover

Claude Code 2.1.333 sent `2026-07-28`, and it called `server/discover` first. Modern traffic is therefore not untested in the wild: at least one released client sends it today.

| # | Time (UTC) | Since first | HTTP | MCP method | Version | Session id | Reply |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-12T12:25:21Z | +0 s | POST | server/discover | 2026-07-28 | absent | 200 |
| 2 | about 12:25:21 | +0 s | POST | not field-logged; wrangler access line only | absent | absent | 200, reply still streaming |
| 3 | 2026-12-12T12:25:21Z | +0 s | POST | tools/list | 2026-07-28 | absent | 200 |
| 4 | 2026-12-12T12:26:21Z | +61 s | POST | server/discover | 2026-07-28 | absent | 200 |
| 5 | about 12:26:21 | +61 s | POST | not field-logged; wrangler access line only | absent | absent | 200, reply still streaming |
| 6 | 2026-12-12T12:26:21Z | +61 s | POST | tools/list | 2026-07-28 | absent | 200 |
| 7 | 2026-12-12T12:26:59Z | +98 s | POST | tools/call | 2026-07-28 | absent | 200 |

Rows 2 and 5 come from wrangler's own access lines (`[wrangler:info] POST /mcp 200 OK`). The log holds 8 such `/mcp` lines but only 6 field-log lines. The probe writes a field-log line only after it has read the reply to the end (`spikes/issue-1/src/probe.ts`, `finishRecord`), so each extra POST is a reply that either stayed open or whose read failed. A long-lived stream is the likelier cause, because the Inspector's `auto` run showed the same pattern with a request its own UI listed as pending, but this log alone does not prove it. Which method the two requests called is not recorded either; `subscriptions/listen`, the modern stream method in `@modelcontextprotocol/server` 2.3.1, is one candidate. The `GET stream opened: no` cell in the findings table is true, but on the modern path the stream is a POST, which that column does not cover.

Claude Code sent `server/discover`, a stream request and `tools/list` again about 60.5 seconds after the first set (12:25:21.153 to 12:26:21.666 for `server/discover`), before it called the tool. The log does not say why. The first stream ending and Claude Code reconnecting is one explanation; a periodic refresh is another. One run cannot tell them apart.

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

No tested client fell back, so the 60-second correlation window remains unchecked against real traffic.

## Origin and OPTIONS

MCP Inspector 1.0.6 in Direct mode sent an `OPTIONS` preflight first, with `Origin: http://localhost:6274`, which is the Inspector page's own origin. Its `User-Agent` was Chrome's, `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36`. The probe answered 405 with no CORS headers, so the browser never sent the real `initialize`, and the connection failed:

| # | Time (UTC) | HTTP | Origin | Reply |
| --- | --- | --- | --- | --- |
| 1 | 2026-12-12T12:48:26Z | OPTIONS | `http://localhost:6274` | 405 (-32000) |

Two consequences follow. A browser-based client cannot reach the probe until the probe answers the preflight itself, which ADR-0001 already says the probe must do. And the only `Origin` the probe has seen is a local development address, so there is no observed public origin to put in an allowlist yet.

In Via Proxy mode, the same Inspector sent no `Origin` and no `OPTIONS`, because its Node.js proxy made the requests (`User-Agent: node-fetch`).

Inspector 1.0.6 showed a banner during the run: "MCP Inspector v1 is deprecated" and "v1 receives security fixes only". The 1.0.9 banner adds a date: v1 "reaches end of life on January 1, 2027", after which it gets no fixes at all. Inspector 2.x makes every request from its Node.js backend, which the 2.19.0 runs confirm: no `Origin`, no `OPTIONS`, and `User-Agent: node`. So the one released browser client found that calls a server from the browser itself stops being maintained in under three weeks, and the probe should not plan its origin policy around it.

## Proxy identity

In Via Proxy mode, MCP Inspector 1.0.6's Node.js proxy forwarded the browser page's messages. The probe saw the end client's `clientInfo` name, `inspector-client`, but the proxy's `User-Agent`, `node-fetch`. The name `inspector-client` appears in the browser bundle of `@modelcontextprotocol/inspector-client@1.0.6` (`dist/assets/index-CMQjLqo6.js`), not in `@modelcontextprotocol/inspector-server@1.0.6`, which fits a proxy that forwards messages unchanged.

`mcp-remote` 0.18.3 does neither of the two simple things. It forwards Cursor's `clientInfo` but rewrites the name, so the probe saw `cursor-vscode (via mcp-remote 0.18.3)`: the end client's name with the proxy's name and version appended. It kept Cursor's `clientInfo.version` (`1.0.0`) and Cursor's capabilities unchanged, and sent its own `User-Agent`, `undici`.

Before each real session, `mcp-remote` also opened a separate connection of its own, with `clientInfo` `{"name":"mcp-remote-fallback-test","version":"0.0.0"}` and empty capabilities. It sent `initialize` and `notifications/initialized`, tried a GET stream, and never called a tool. This happened once per start: the owner restarted Cursor during the run, and both starts show it.

| # | Time (UTC) | HTTP | `clientInfo` name | Session id | Reply |
| --- | --- | --- | --- | --- | --- |
| 1 | 12:54:32 | GET | absent | absent | 405 |
| 2 | 12:54:33 | POST `initialize` | `mcp-remote-fallback-test` | minted `93ff0362…` | 200 |
| 3 | 12:54:33 | POST `notifications/initialized` | absent | `93ff0362…` | 202 |
| 4 | 12:54:33 | POST `initialize` | `cursor-vscode (via mcp-remote 0.18.3)` | minted `debd05e6…` | 200 |
| 5 | 12:54:33 | POST `tools/list` | absent | `debd05e6…` | 200 |
| 6 | 12:55:02 | POST `tools/call` | absent | `debd05e6…` | 200 |

The table is shortened to the requests that matter, and session ids are cut to their first eight characters; the full ids are in the log. The log also holds GET requests to `/mcp` answered 405, some with no session id or protocol version, from `User-Agent` `undici` and `node`. The log alone does not show which part of `mcp-remote` sent those.

Before each connection, `mcp-remote` also looked for OAuth metadata. wrangler's access lines show 18 GET requests in three rounds of six, to `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration/mcp` and `/mcp/.well-known/openid-configuration`, all answered 404. Field-log mode covers `/mcp` only, so these requests have no timestamps or headers in the field log. The real probe will see the same discovery requests from any client that supports OAuth, and should answer them deliberately.

Two consequences follow for canimcp. First, a proxied client arrives under a name that matches no record: `cursor-vscode (via mcp-remote 0.18.3)` slugifies to `cursor-vscode-via-mcp-remote-0.18.3`, not `cursor-vscode`. Stripping a trailing ` (via mcp-remote <version>)` would recover the end client. Second, `mcp-remote-fallback-test` is a connectivity check, not a client, so the probe or canimcp has to ignore it rather than record it as a client that supports nothing.

## Identity cases

### SDK default names

No tested client sent an SDK default name. The nearest case is `mcp-remote`'s own connectivity check, `mcp-remote-fallback-test` at version `0.0.0`, described under Proxy identity. MCP Inspector's `clientInfo.version`, `1.0.6`, does match its release. Cursor 3.34.14 sent `clientInfo.version` `1.0.0`, which does not match its app version; the app version appears only in its `User-Agent`, `Cursor/3.34.14 (darwin arm64)`. So for Cursor, `clientInfo.version` cannot tell two app versions apart, and canimcp's history would need the `User-Agent` for that.

### The same client at two versions

MCP Inspector 1.0.6 and 1.0.9, both Via Proxy, sent the same request sequence (`initialize`, `notifications/initialized`, a GET stream answered 405, `tools/list`, `tools/call`), the same protocol version `2025-11-25`, the same capabilities and the same `User-Agent`, `node-fetch`. Only `clientInfo.version` differed: `1.0.6` against `1.0.9`. So for these two releases, canimcp would record the same shape twice under two versions.

Across the major versions, MCP Inspector 1.0.9 and 2.19.0 (both in the legacy era) differ in more than the version. The name changed from `inspector-client` to `mcp-inspector`, the `User-Agent` changed from `node-fetch` to `node`, and 2.19.0 added four capability extensions: `io.modelcontextprotocol/tasks`, `io.modelcontextprotocol/ui`, `io.modelcontextprotocol/skills` and `io.modelcontextprotocol/events`.

## Dual-era blind spot

Claude Code 2.1.333 stayed modern from its first request: it never sent a legacy `initialize`. This run cannot show whether it would fall back to `initialize` against a legacy-only server, because the probe answered `server/discover`. If it can fall back, it is a dual-era client whose legacy declaration the probe never sees.

Cursor 3.34.14 and MCP Inspector 1.0.6 and 1.0.9 (Via Proxy) sent a legacy `initialize` with `2025-11-25` and never tried `server/discover`, so none of them is dual-era against this probe. The probe sees their full legacy declarations.

Two dual-era runs were not made. `mcp-remote` 0.18.3 has a `--protocol` option with `legacy` (the default) and `auto`, so it can negotiate either era, but it ran only in its default. And MCP Inspector 2.19.0 was not run with `--protocol-era modern`.

MCP Inspector 2.19.0 is the dual-era case the issue asks about. With `--protocol-era auto`, it called `server/discover`, the probe answered, and it stayed modern for the whole session, so its legacy declaration and fallback never reached the probe. Only a second run in its default `legacy` era showed the legacy path. The two runs declared identical capabilities, so for this client the blind spot hides the era, not the capabilities:

| Run | First request | Protocol version | Session id | Capabilities |
| --- | --- | --- | --- | --- |
| default (`legacy`) | `initialize` | `2025-11-25` | minted and echoed | identical |
| `--protocol-era auto` | `server/discover` | `2026-07-28` | none | identical |

The `auto` run also shows the gap in the field log. The Inspector's own message list shows a fifth request at 13:05:16 that stayed pending, which the server acknowledged with `notifications/subscriptions/acknowledged`. wrangler's access lines confirm it arrived (5 `/mcp` lines against 4 field-log lines), but the field log has no line for it, so its method is not recorded. It is most likely `subscriptions/listen`, the method `@modelcontextprotocol/server` 2.3.1 defines for a modern server-to-client stream. The spike writes a request's line only after the reply has been read to the end (`finishRecord` waits on the copied response body, `spikes/issue-1/src/probe.ts` line 277). A stream that stays open never ends, so it is never logged, and stopping the Worker discards it. The real probe must record what a request declares when it arrives, not when the reply finishes, or it will miss every long-lived stream.

## clientInfo names

### Names that do not match a canimcp client (input for an alias table)

`claude-code` and `cursor-vscode` matched canimcp's `claude-code` and `cursor-vscode` records by their exact `clientInfo_name`, so neither needs an alias.

`inspector-client` (MCP Inspector v1) and `mcp-inspector` (MCP Inspector v2) matched no canimcp record, not even by slug. canimcp has no MCP Inspector record at commit `1a5e80c`, so it needs one record with both names, because the name changed between major versions.

`cursor-vscode (via mcp-remote 0.18.3)` matched nothing either. It is Cursor behind `mcp-remote`, so it needs the suffix rule described under Proxy identity rather than an alias per version.

`mcp-remote-fallback-test` matched nothing, and it should not get a record or an alias, because it is `mcp-remote`'s connectivity check, not a client.

### Names the owner agrees may appear in the sample report

The owner agreed on 2026-12-12 that Claude Code, Cursor and MCP Inspector may be named in the sample report. `mcp-remote` is named because the issue itself names it as the proxy case.

## Commands run and manual steps

Each entry is noted as run once.

| Step | Command or action | Run |
| --- | --- | --- |
| Install dependencies | `npm ci` in `spikes/issue-1`, as the runbook's first step | once, before the first run |
| Get canimcp | `git clone --depth 1 https://github.com/blues/canimcp.git <canimcp checkout>`; the checkout was at commit `1a5e80c` | once |
| Start the Worker for Claude Code | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-claude-code-2.1.333.log` | once |
| Sanity check | `curl -s -o /dev/null -X OPTIONS http://localhost:8787/mcp -H "origin: https://check.example.test"` | once |
| Connect Claude Code and call the tool | `claude mcp add --transport http probe http://localhost:8787/mcp`, then Claude Code 2.1.333 asked to call `spike_echo` | once |
| Summarise | `node scripts/field-summary.ts .tmp/field-claude-code-2.1.333.log --canimcp <canimcp checkout>` | once |
| Start the Worker for Cursor | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-cursor-3.34.14.log` | once |
| Connect Cursor and call the tool | Cursor 3.34.14 given the `probe` server at `http://localhost:8787/mcp` in an `mcp.json`, as the runbook's Cursor section describes, then its agent asked to call `spike_echo` | once |
| Summarise | `node scripts/field-summary.ts .tmp/field-cursor-3.34.14.log --canimcp <canimcp checkout>` | once |
| Start the Inspector | `npx @modelcontextprotocol/inspector@1.0.6`, then the printed URL opened in Chrome | once |
| Start the Worker for Direct mode | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-inspector-1.0.6.log` | once |
| Connect in Direct mode | Transport Type set to Streamable HTTP, URL `http://localhost:8787/mcp`, Connection Type Direct, then Connect; the connection failed after the preflight | once |
| Start the Worker for Via Proxy mode | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-inspector-1.0.6-proxy.log` | once |
| Connect Via Proxy and call the tool | Connection Type Via Proxy, then Connect, then `spike_echo` run from the Tools tab | once |
| Summarise | `node scripts/field-summary.ts <each Inspector log> --canimcp <canimcp checkout>` | once per log |
| Start the Worker for `mcp-remote` | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-mcp-remote-0.18.3-cursor.log` | once |
| Point Cursor at `mcp-remote` | the `probe` entry in the throwaway folder's `.cursor/mcp.json` replaced with `probe-via-mcp-remote`, command `npx`, args `["mcp-remote@0.18.3", "http://localhost:8787/mcp", "--allow-http", "--transport", "http-only"]` | once |
| Call the tool through `mcp-remote` | Cursor restarted, then its agent asked to call `spike_echo` | twice: once, then again after the owner closed and reopened Cursor |
| Summarise | `node scripts/field-summary.ts .tmp/field-mcp-remote-0.18.3-cursor.log --canimcp <canimcp checkout>` | once |
| Start the Worker for Inspector 1.0.9 | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-inspector-1.0.9-proxy.log` | once |
| Start Inspector 1.0.9 and call the tool | `npx @modelcontextprotocol/inspector@1.0.9`, then Streamable HTTP, URL `http://localhost:8787/mcp`, Connection Type Via Proxy, Connect, and `spike_echo` from the Tools tab | once |
| Summarise | `node scripts/field-summary.ts .tmp/field-inspector-1.0.9-proxy.log --canimcp <canimcp checkout>` | once |
| Start the Worker for Inspector 2.19.0, legacy | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-inspector-2.19.0-legacy.log` | once |
| Inspector 2.19.0, legacy, call the tool | `npx @modelcontextprotocol/inspector@2.19.0 --server-url http://localhost:8787/mcp --transport http`, then the printed URL opened and `spike_echo` executed from the Tools tab | once |
| Start the Worker for Inspector 2.19.0, auto | `npx wrangler dev --local --var FIELD_LOG:1 2>&1 \| tee .tmp/field-inspector-2.19.0-auto.log` | once |
| Inspector 2.19.0, auto, call the tool | `npx @modelcontextprotocol/inspector@2.19.0 --server-url http://localhost:8787/mcp --transport http --protocol-era auto`, then the printed URL opened and `spike_echo` executed from the Tools tab | once |
| Summarise | `node scripts/field-summary.ts <each 2.19.0 log> --canimcp <canimcp checkout>` | once per log |
| Clean up | `claude mcp remove probe`, and the throwaway folder's `.cursor` directory deleted, as the runbook's last step asks | not recorded in the run notes |
