# Field test with released MCP clients, November 2026

Issue: schalkneethling/canimcp-probe#2. The issue names this file `field-test-2026-10.md`, but the run happens in November 2026, so the file carries that date.

**Status: skeleton.** Every cell below reads `TODO (owner run)` until the owner has run the clients with the steps in [`field-test-runbook.md`](field-test-runbook.md). This file makes no claim about any real client yet.

## Summary

TODO (owner run)

## Method

TODO (owner run): the clients and their exact versions, the Worker commit, and the date of each run.

## Findings table

One row per client and version. Write `absent` for a value the client did not send. Never leave a cell blank.

| Client and version | Protocol revision sent | Conveyed by | clientInfo as sent | Capabilities (verbatim) | server/discover first | GET stream opened | Session id echoed | notifications/initialized sent | DELETE sent | Accept | Origin | OPTIONS preflight first | Sent 2026-07-28 | Era(s) the probe saw | Fell back to legacy |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TODO (owner run): command-line client | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) |
| TODO (owner run): desktop client | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) |
| TODO (owner run): browser-based client | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) | TODO (owner run) |

## Version 2026-07-28 and server/discover

TODO (owner run): name each client that sent `2026-07-28` and say whether `server/discover` came first. If no tested client sent it, say so in one sentence, and state that the pilot spec treats modern traffic as untested in the wild.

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

TODO (owner run): which clients are dual-era and stayed modern, so a legacy declaration and fallback never reached the probe.

## clientInfo names

### Names that do not match a canimcp client (input for an alias table)

TODO (owner run)

### Names the owner agrees may appear in the sample report

TODO (owner run)

## Commands run and manual steps

Each entry is noted as run once.

TODO (owner run)
