# Pilot spec: a passive MCP client probe for canimcp

This spec answers the six questions in [blues/canimcp#32](https://github.com/blues/canimcp/issues/32) with a concrete choice each, shows a sample observation report built from a real field test, and ends with the questions whose answers change the design. Nothing on the canimcp side starts until Brandon agrees or amends it.

**Status:** draft for review, December 2026. **Evidence:** the SDK spike ([ADR-0001](adr/0001-sdk-strategy.md)) and the field test with released clients ([findings](findings/field-test-2026-12.md)). **Sample:** [`sample-observation-report.json`](sample-observation-report.json), which validates against [`observation-report.schema.json`](observation-report.schema.json).

## How it works, in one paragraph

A developer adds the probe's URL to their MCP client as a remote server, the same way they would add any Streamable HTTP server. The client connects, and the developer asks it to call the probe's one tool, `describe_observation`. The tool replies with what the probe saw: the protocol revision, the `clientInfo` the client sent, its declared capabilities, and a few transport facts. The probe stores the same facts, with no IP address, User-Agent or other detail that identifies the person (an optional reporter label is the one exception, see section 6), and publishes an aggregated report. canimcp reads the report with its own ingest script, the way `scripts/ingest-conformance.ts` reads a conformance report today.

```
MCP client ──(its normal connection)──▶ probe endpoint ──▶ stored observation
     ▲                                        │                    │
     └──── describe_observation reply ◀───────┘                    ▼
                                                           aggregated report
                                                                   │
                                        canimcp ingest script ◀────┘
```

## 1. Is it useful, and does it overlap with the conformance harness?

**Decision: the probe complements the conformance harness and does not extend it.** The two answer different questions, so neither replaces the other.

The conformance harness drives a client through scenarios and records pass or fail per feature. It needs a client it can install and automate. The probe needs nothing installed: it records what a released client sends when a person connects it, including desktop and hosted clients nobody can automate. So conformance answers "does it work", and the probe answers "what does it claim and how does it speak".

| Aspect                            | Conformance harness         | Passive probe                                        |
| --------------------------------- | --------------------------- | ---------------------------------------------------- |
| Needs to run the client           | yes                         | no; the user connects it                             |
| Evidence                          | behaviour against scenarios | what the client declared and sent                    |
| Can produce `no`                  | yes (a failed scenario)     | no (a missing capability is not evidence of absence) |
| Covers hosted and desktop clients | only those it can automate  | any client that can add a remote server              |

The field test showed the value is real. Claude Code 2.1.333 already speaks `2026-07-28` and calls `server/discover`, while canimcp's record for it, at commit `1a5e80c`, gives `protocolVersion: 2025-06-18` and has no `core.*` cells. MCP Inspector 2.19.0 can speak either era, and canimcp has no record for it at all.

## 2. Where does the collector live?

**Decision: the collector lives in this separate repository, [`schalkneethling/canimcp-probe`](https://github.com/schalkneethling/canimcp-probe), and emits a report that canimcp ingests.** This follows Brandon's answer in #32.

There are three reasons. The privacy and retention obligations (a public endpoint, stored rows, a deletion route) stay in the collector's repository, not in canimcp's. The probe runs on Cloudflare Workers with its own deployment and secrets, which canimcp does not need. And canimcp's side stays small: an `observed` provenance, an ingest script and a schema, the same pattern as the conformance ingester.

The canimcp-side work is five pull requests, each small enough to review on its own: the `observed` provenance and labels, the ingest script and staging tree, the build and UI marker for staging evidence, the corroboration gate and promotion, and the ingest workflow. I write all five, from a fork, and each waits for your review.

The published reports carry the CC-BY 4.0 licence, the same as canimcp's data (`LICENSE-data`), so canimcp can use them without a second licence question.

## 3. Should observed traffic be its own provenance type?

**Decision: yes, a new provenance value `observed`, next to `manual`, `conformance`, `apify` and `submission`.** It marks a cell whose evidence is a client's own declaration seen on the wire, which no existing value describes.

Two rules keep it honest. An observation only ever produces `yes`, because a client that does not declare a capability might still support it. And `observed` never overwrites a cell whose provenance is `manual`, `submission` or `conformance`; a disagreement is flagged for review, the way `ingest-conformance.ts` already flags conflicts with human-owned cells instead of applying them. It may replace an `apify` cell or an earlier `observed` cell, because both are imported evidence rather than a person's judgement, but a promotion that disagrees with any existing non-`unknown` cell is still flagged and not written.

### Proposed mapping from protocol facts to canimcp features

These rows are proposals for Brandon to accept, change or drop one by one. They live in canimcp's ingest script, not in the probe's report, so the report stays a record of what was seen and canimcp decides what it means.

| Protocol fact the probe sees                                            | canimcp feature id          | Note                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Era `modern` (protocol revision `2026-07-28` in each request's `_meta`) | `core.stateless`            |                                                                                                                                                                                                                                                                                                                                                            |
| A `server/discover` call                                                | `core.discovery`            |                                                                                                                                                                                                                                                                                                                                                            |
| A `tools/list` call                                                     | `tools.list`                |                                                                                                                                                                                                                                                                                                                                                            |
| A `tools/call` call                                                     | `tools.call`                |                                                                                                                                                                                                                                                                                                                                                            |
| Any MCP request sent as an HTTP POST                                    | `transport.streamable_http` |                                                                                                                                                                                                                                                                                                                                                            |
| Declared `roots`                                                        | `roots.list`                |                                                                                                                                                                                                                                                                                                                                                            |
| Declared `sampling`                                                     | `sampling.createMessage`    |                                                                                                                                                                                                                                                                                                                                                            |
| Declared `sampling.tools`                                               | `sampling.tools`            |                                                                                                                                                                                                                                                                                                                                                            |
| Declared `elicitation` as an empty object, or with `form`               | `elicitation.create`        | An empty object means form mode, as canimcp's Apify import already reads it.                                                                                                                                                                                                                                                                               |
| Declared `elicitation.url`                                              | `elicitation.url`           |                                                                                                                                                                                                                                                                                                                                                            |
| A GET-first opening in the deprecated HTTP+SSE style                    | `transport.sse`             | **Reported only, never promoted or ingested.** The probe answers it with 405, so it shows an attempt, not support. A GET carries no `clientInfo`, so it can only be tied to a client through a session id, and the field test shows a false positive: `mcp-remote` running with `--transport http-only` still sent five GET requests without a session id. |

The table has no row for `logging.message`, because the probe advertises no `logging` capability, so it never sends log messages and cannot see whether a client handles them.

It has no row for `subscriptions.listen` either, although the field test suggests modern clients call it. Claude Code and MCP Inspector 2.19.0 each sent requests that stayed open as streams, and the server acknowledged Inspector's with `notifications/subscriptions/acknowledged`. But the spike wrote a request's record only after its reply finished, so the method of those requests was never recorded, and calling `subscriptions/listen` against a server that sends no notifications says little about whether a client handles them. The row is a follow-up for when the probe records each request on arrival (issue #5).

It has no row for any `tasks.*` or `skills.*` feature. Claude Code and MCP Inspector 2.19.0 declare the `io.modelcontextprotocol/tasks` extension, and Inspector 2.19.0 also declares `io.modelcontextprotocol/skills`. But declaring an extension does not say which of `tasks.tools`, `tasks.get`, `tasks.update` and `tasks.cancel`, or which `skills.*` feature, a client supports, and the report publishes only the extension's key paths. This is the same restraint canimcp shows for Apify's `tasks` key (commits `f7994d7` and `e035c21`), and it holds until Brandon says otherwise.

One detail for the Apify import, which this spec does not change: `scripts/import-apify.ts` maps `elicitation.url` only when the value is `true`. Every client in the field test sent `"url": {}`, an object, so if Apify's data follows the wire format, that check would miss it.

#### Worked example: the Claude Code shape

The sample report's first shape (`ba10e2d77c142287`) is Claude Code 2.1.333. Its capabilities are `roots`, `elicitation` with `form` and `url`, and the `io.modelcontextprotocol/tasks` extension. It called `server/discover`, `tools/list` and `tools/call`. Under the table above, canimcp's ingest would derive these cells, all `yes` with provenance `observed`:

| Feature                                 | Because                                      |
| --------------------------------------- | -------------------------------------------- |
| `core.stateless`                        | era `modern`                                 |
| `core.discovery`                        | called `server/discover`                     |
| `tools.list`, `tools.call`              | called both                                  |
| `transport.streamable_http`             | sent its requests as POST                    |
| `roots.list`                            | declared `roots`                             |
| `elicitation.create`, `elicitation.url` | declared `elicitation` with `form` and `url` |

The `tasks` extension produces nothing, by the restraint above. None of these cells is canonical yet, because the field test came from one reporter; section 4 says what it takes.

## 4. What corroboration is required, and how can it be gamed?

**Decision: an observation reaches canonical data only with two observations from two distinct reporter labels, or with a maintainer's review in the pull request; until then it stays in a staging layer.** This is the conservative start Brandon proposed in #32, with one refinement about versions.

A single observation can move a cell from `unknown` to a reported state, shown with a distinct label. Promotion to a canonical `yes` needs the corroboration above. Brandon suggested that two client versions could also count. The recommendation here is narrower: two versions corroborate only when they come from two distinct reporter labels, because one person running two versions is still one source. Otherwise a maintainer reviews.

The report can prove two distinct labels only within one shape. A shape's `reporters` count says how many labels sent that exact shape, so `reporters: 2` or more corroborates every cell that follows from the shape's own fields: its era and its declared capabilities. A cell that follows from a method, such as `tools.list` from a `tools/list` call, needs more, because two labels can send the same shape while only one of them calls `tools/list`. So each method in a shape carries its own `reporters` count, and a method-derived cell is corroborated by that count, not the shape's. `transport.streamable_http` needs neither, because every encounter begins with a POST. For example, if two labels send identical declarations and only the first calls `tools/call` twice, the shape has `reporters: 2`, but `tools/call` has `requests: 2` and `reporters: 1`, so `tools.call` is not promoted; repeated calls from one label never count as a second reporter. Across shapes the report cannot prove two labels: two versions with `reporters: 1` each may come from one person or two, and the per-client `reporters` count covers all versions without saying who sent which capability. So the ingester promotes a cell automatically only when one shape that implies it has `reporters` of 2 or more, counted per method for a method-derived cell. When the evidence is spread over several shapes, the cell goes to maintainer review, and a client block with `reporters: 1` shows the reviewer it came from one label.

### What a reporter label is

A reporter label is an optional random string the developer puts in the endpoint path, `/mcp/r/<label>`, matching `^[A-Za-z0-9_-]{8,32}$`. Anything else is treated as no label, and the request is still served. The label is the only thing that tells two reporters apart, because the probe stores no IP address and no User-Agent.

### How it can be gamed, and what limits it

The obvious attack is one person inventing many labels to fake corroboration. Labels are free, so the defence is not the label; it is that canonical data still passes through canimcp's pull-request review, and the published report shows counts a reviewer can judge. Three mechanisms limit cost and noise:

- **Rate limiting** keys on a transient IP-derived value that exists only inside the limiter call and is never stored or logged by the probe. Cloudflare's rate limiter keeps a counter for that key during its window, which is the one place the probe's own code puts an IP-derived value, briefly and outside the probe's data. Separately, Cloudflare keeps sampled traffic records for the domain, with IP addresses and URLs, for at least 31 days; the privacy notice says so. The reporter label is a second, narrower key, so neither many labels from one address nor one label from many addresses gets past it. An IPv6 address is keyed on its /64 prefix, because one host is commonly given a whole /64. A limited request gets 429 with `Retry-After: 60` and no stored row. The limit is 100 requests a minute per key, approximate and counted per Cloudflare location. If the limiter fails on a request to the MCP endpoint, the request is served, because the daily caps still bound what is stored; a deletion request gets 503 instead, because no cap bounds deletions. Deletion requests are counted separately from MCP requests, so a client that is over the limit does not block its developer's deletion. If the Worker has no limiter binding at all, it refuses every request with 500, because that is a configuration error.
- **A per-label daily cap** of 500 rows stops one label from flooding the store by accident. It is not a firm limit on a person: a new label starts at zero, and so does a label whose rows were deleted with `/forget`.
- **A global daily cap** of 7,000 rows stops storing once reached, while the protocol is still served and the tool says nothing was stored, and it raises one alert line. An attacker can exhaust it, which blocks legitimate observations for the rest of that day. So it protects cost, not data quality.

Both caps count rows stored in a UTC day, from 00:00 UTC. A request over either cap is still answered, and its tool text says `Stored: no (daily cap)`. A stored request writes 7 D1 rows, 5 for the observation and 1 for each daily count, and the purge that later deletes it writes up to 7 more, because D1 counts a deleted row as a row written. So at the cap the probe writes at most 98,000 rows a day, inside the Workers Free plan's 100,000 even though the probe runs on Workers Paid. Deleting with `/forget` moves a row's purge cost to an earlier day, so forgetting many rows at once can take that day over the figure. A request that no cap admits writes nothing, apart from one alert mark a day.

Signed observations and maintainer-issued labels would raise the bar, and both are listed as follow-ups rather than built now, because Brandon's review is the real gate.

## 5. How are `clientInfo`, identity and version history handled?

**Decision: each client version at each protocol revision is its own shape, the probe records names exactly as sent, and canimcp decides how a name maps to a client record.** The probe never guesses identity.

### Each version is its own shape

A shape is what one client version declared at one protocol revision. MCP Inspector 1.0.6 and 1.0.9 sent identical capabilities, but they are two shapes, so canimcp can keep a version history and see when a client changed. MCP Inspector 2.19.0 produced two shapes, one per era, because it speaks both.

### Matching names is canimcp's call

The probe publishes a name; canimcp's ingest matches it with the same rule `ingest-conformance.ts` uses, an exact `clientInfo_name`, then an `id`, then a slug. The field test, checked against canimcp at commit `1a5e80c`, found exact matches for `claude-code` and `cursor-vscode`, and none for MCP Inspector under either of its names (`inspector-client` in v1, `mcp-inspector` in v2). That needs a canimcp record or alias, which is Brandon's decision.

### Proxy identities

A proxy can change the name. `mcp-remote` 0.18.3, in front of Cursor, sent `cursor-vscode (via mcp-remote 0.18.3)`: the end client's name with the proxy's name and version appended. It also opened a connection of its own as `mcp-remote-fallback-test` 0.0.0 before each real session. The recommendation is that canimcp strips a trailing ` (via mcp-remote <version>)` before matching, for example through the alias table its observation ingester adds, and ignores `mcp-remote-fallback-test`, which is a connectivity check rather than a client. So that canimcp receives the name, the probe ignores the same suffix when it checks the name against the allowlist below; the name itself is published as sent. Inspector v1's proxy appears to forward the browser's `inspector-client` name unchanged: that name is in the Inspector's browser bundle, and the probe saw it with the proxy's `node-fetch` User-Agent.

### SDK default names and missing `clientInfo`

No released client in the field test sent an SDK default name or omitted `clientInfo`. Both will happen. A missing name or version is recorded as absent, not as an empty string, and published as `null` with `clientInfo_suppressed: false`, so a reader can tell "not sent" from "withheld".

### Which names are published

A name appears in the public report only if it is on a known-client allowlist (canimcp's client names and ids) or was seen from at least two distinct reporter labels. Otherwise the shape is published with `clientInfo_name: null`, `clientInfo_title: null` and `clientInfo_suppressed: true`, because a title can repeat the name; its version stays, so each version is still its own shape. The shape id is computed over the published fields only, so it never hashes a withheld name. Two consequences follow: two different suppressed clients with the same version and capabilities share one shape, and a shape's id changes in the report where its name is first published.

This keeps a one-off name, such as an internal tool's, out of the public report, but it does not remove every free-text field. A suppressed shape still publishes its version string (capped at 200 characters) and the capabilities the MCP specification defines (`roots`, `sampling`, `elicitation`, `tasks`) as sent, within the 8 KiB cap. Every other capability key, including `experimental` and `extensions`, is published as key paths only, and a JSON-RPC method outside the client methods the MCP SDK defines is counted under `other`. Holding back whole shapes until two reporter labels have seen them would close the gap at the cost of hiding new clients; that is listed as an option, not chosen.

### What privacy costs identity

Because the User-Agent is never stored, the probe cannot always tell two releases of a client apart. Cursor 3.34.14 sent `clientInfo.version` `1.0.0`, and only its User-Agent named the app version. If Cursor keeps that value across releases, the probe sees one shape where there were several. That is an accepted cost of not storing the User-Agent.

## 6. What does the collector avoid retaining?

**Decision: the probe stores the protocol facts Brandon listed, plus the handful of request facts below that make them usable, and nothing that identifies a person except an optional reporter label the developer chooses; rows are deleted after 90 days, and a developer can delete their own rows at any time.** The additions beyond Brandon's list are the `clientInfo` title, the arrival time, the observation and encounter ids, the reply facts and the reporter label; question 11 asks about them.

### What is recorded

These are copied verbatim into issue #5, which implements them.

```
Recorded for each observation:
- protocol revision, as sent
- clientInfo name, version and title
- declared capabilities: values under the keys the MCP specification defines (sampling, elicitation, roots, tasks) as sent, and under every other key only each value's type
- header presence and match facts (whether a header was present, and whether it matched the body), never the header value
- the JSON-RPC method
- the HTTP method, and the Accept header reduced to a preference (JSON, SSE, both or neither)
- whether an Origin header was present, and whether the probe accepted it
- the reply: HTTP status, JSON-RPC error code, and the protocol revision the probe negotiated
- the date and time the request arrived
- an optional reporter label, from the endpoint path
- a random observation id
- the session id the probe minted, used as the encounter id that joins a legacy session's requests
Every stored string is capped at 200 characters, including each string under a capability key the MCP specification defines. Over the cap, the stored value is {"_truncated": true}.
Under experimental, extensions and any other capability key the MCP specification does not define, every value is replaced by its JSON type name ("string", "number", "boolean" or "null"). Keys, nesting and array lengths are kept. A capability key longer than 200 characters is left out at every depth, because a key is free text too.
Capabilities are capped at 8 KiB. Over the cap, the stored value is {"_truncated": true} plus the list of top-level keys and keys_complete. A key longer than 200 characters is left out, keys are added in the order received until one more would take the serialized value over 8 KiB, and keys_complete is false if any key was left out.
```

The probe also stores four facts it derives from these: the protocol era, how it classified the request or why it refused it, the shape id, and the form in which the capabilities were stored.

### What is never recorded

```
Never recorded:
- IP address, or any hash of it
- User-Agent
- Authorization and Cookie headers
- the Mcp-Name value, because it can be a resource URI
- the Origin value
- a session id the probe did not mint
- tool arguments, or any other part of a request body beyond the declarations above
```

### Retention and deletion

Rows are purged after 90 days. The daily counts behind the caps in section 4 hold a reporter label too, and the same daily purge deletes every count from before the current UTC day. A developer can delete one observation by its id, or all rows for their reporter label, with a `POST /forget` request; the tool's reply gives the exact `curl` command for its own observation. The body is JSON, either `{ "observation_id": "..." }` or `{ "reporter_label": "<label>" }`. Knowing the id or the label is the only authentication, so anyone who learns or guesses a label can delete its rows, which is a reason to use a long random one. A deletion is answered with 204, and an unknown id, a malformed id and a label with no rows all get the same 404, so a miss never says why it missed. A row that is still being written when a deletion runs can be stored just after it, so a developer who has just used the probe should send the request again after a few seconds. The probe does not remember deletions to block late rows, because that would mean storing the label it was asked to forget. Deleting by label also deletes that label's daily counts, whatever their day. Deleting by id leaves that label's count, and either deletion leaves the global count. A count can hold the random id of the last row it admitted, even when that row is gone, until the first purge after the count's own UTC day ends. The command is written for a POSIX shell. Published reports are aggregates and cannot be retracted, and the privacy notice says so.

### The report's data statement

The reporter label is a persistent pseudonymous identifier: it links a person's observations to each other, even though it does not name them. So the report's data statement says:

```
personal_data_stored: 'pseudonymous reporter labels only'
```

It never claims nothing personal is stored.

### Extension and experimental capabilities

The probe database stores the capabilities the MCP specification defines (`sampling`, `elicitation`, `roots`, `tasks`) as sent, with each string inside them capped at 200 characters. Under `experimental`, `extensions` and any other key the specification does not define, it stores only each value's JSON type name, never the value, so free text under those keys, such as a local path or a token, never reaches the database (Brandon's answer to question 14). Under the four defined keys a string of up to 200 characters is still stored as sent; issue #38 proposes closing that too. The whole is capped at 8 KiB. The published report includes only the key paths of `experimental` and `extensions`, never their values, because those values are free-form and can carry vendor detail. Any other top-level key the MCP specification does not define is treated the same way. In the sample, Claude Code's `extensions` is published as `{"key_paths": [["io.modelcontextprotocol/tasks"]]}`.

## The dual-era blind spot

**A client that supports both protocol eras stays modern against the probe, so the probe never sees its legacy declaration or its fallback behaviour.** The probe answers `server/discover`, so a dual-era client has no reason to fall back.

The field test showed it. MCP Inspector 2.19.0 with `--protocol-era auto` called `server/discover`, got an answer, and stayed modern for the whole session. Only a second run in its default legacy mode showed the legacy path. For this client the capabilities were identical in both runs, so the blind spot hid the era, not the capabilities, but that will not hold for every client.

**Follow-up: a legacy-only endpoint path**, for example `/mcp/legacy`, which answers `server/discover` as an unsupported method, so a dual-era client falls back and the probe records both its eras and the fallback.

A second gap has the same root. A client that speaks only the older HTTP+SSE transport would open with a GET and receive 405. No such client was tested, so whether it gives up or tries Streamable HTTP is an expectation, not an observation. Either way the GET alone cannot be tied to a client, which is why `transport.sse` is reported only.

## Alternatives considered

**A no-storage echo probe.** The probe would store nothing, and the developer would paste the tool's reply into canimcp's existing [support report form](https://github.com/blues/canimcp/issues/new?template=client-support-report.yml). It is the most private option, and it loses for three reasons. Nothing is counted, so corroboration can never come from observations, only from review. There is no version history, because each paste is a single snapshot. And it is manual and lossy: a person retypes or trims a capabilities object, and most never submit at all.

**Extending the conformance harness.** It would keep one ingest path, but the harness needs clients it can run, which is the limit the probe exists to get around.

**Active probing of clients.** Testing clients from the outside means installing and driving each one, which is expensive for desktop clients and impossible for hosted ones.

**Logging at the edge instead of in the Worker.** Platform request logs record request metadata the probe has no control over, such as URLs and client addresses, which contradicts the never-recorded list. The probe writes its own rows from an allowlist instead.

## The sample report

[`sample-observation-report.json`](sample-observation-report.json) was assembled by hand from the field-test logs, applying the rules above, and validates against the schema sketch below. Every shape came from the field test:

| Shape id           | Client that produced it                    | Version | Revision     | Name in the report                                  |
| ------------------ | ------------------------------------------ | ------- | ------------ | --------------------------------------------------- |
| `ba10e2d77c142287` | Claude Code                                | 2.1.333 | `2026-07-28` | published (`claude-code`)                           |
| `da98d62f0719e10d` | Cursor 3.34.14                             | 1.0.0   | `2025-11-25` | published (`cursor-vscode`)                         |
| `f5d80725cd7604c9` | Cursor 3.34.14 through `mcp-remote` 0.18.3 | 1.0.0   | `2025-11-25` | published (`cursor-vscode (via mcp-remote 0.18.3)`) |
| `8cebec47268d8bf4` | MCP Inspector, Via Proxy                   | 1.0.6   | `2025-11-25` | suppressed                                          |
| `21151db702036f4d` | MCP Inspector, Via Proxy                   | 1.0.9   | `2025-11-25` | suppressed                                          |
| `d906f5fec5da00ec` | MCP Inspector, legacy era                  | 2.19.0  | `2025-11-25` | suppressed                                          |
| `f9745e84bb127769` | MCP Inspector, `--protocol-era auto`       | 2.19.0  | `2026-07-28` | suppressed                                          |
| `cd3efcdd73c878a6` | `mcp-remote`'s connectivity check          | 0.0.0   | `2025-11-25` | suppressed                                          |

Three names are published: `claude-code` and `cursor-vscode` are on canimcp's client list, and `cursor-vscode (via mcp-remote 0.18.3)` passes the allowlist check once the proxy suffix is ignored. Every other name is suppressed, because the field test had no reporter labels, so no name reached two. That is the publication rule working as designed: MCP Inspector would be published once canimcp has a record for it or two people report it. The owner agreed that Claude Code, Cursor and MCP Inspector may be named here, and `mcp-remote` is named in the issue itself.

The counts are small: one reporter, no labels, one day, and no shape is corroborated. They also undercount in two ways, both from the spike rather than the design. wrangler's own access lines show 7 requests from Claude Code and 5 from MCP Inspector 2.19.0 in `auto` mode, but the sample counts 5 and 4, because the spike never recorded requests whose replies stayed open as streams. And `mcp-remote` sent five GET requests with no session id, which no shape counts, because a GET without a session id cannot be tied to a client.

### Schema sketch

Issue #12 turns this sketch into schema version 1. The field names follow issues #5, #12 and #15, so agreeing to the sketch does not commit anyone to names those issues would then change. The sample validates against it with Ajv (draft-07, `allErrors`, strict mode): `npm run validate` in [`tools/spec-checks`](../tools/spec-checks). The same JSON is in [`observation-report.schema.json`](observation-report.schema.json), and a test checks the two copies are identical.

<!-- schema-sketch:start -->

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "https://github.com/schalkneethling/canimcp-probe/blob/main/docs/observation-report.schema.json",
  "title": "canimcp-probe observation report (sketch)",
  "description": "Sketch for the pilot spec (issue #3); issue #12 turns it into report schema v1 with these field names. One report covers one observation window and lists one entry per published shape. It holds no canimcp feature ids: mapping protocol facts to features is canimcp's ingest step.",
  "type": "object",
  "required": [
    "report_version",
    "generated_at",
    "observation_window",
    "producer",
    "data_statement",
    "licence",
    "shapes",
    "clients"
  ],
  "additionalProperties": false,
  "properties": {
    "report_version": {
      "const": 1
    },
    "generated_at": {
      "type": "string",
      "format": "date-time"
    },
    "observation_window": {
      "type": "object",
      "required": ["from", "to"],
      "additionalProperties": false,
      "properties": {
        "from": {
          "$ref": "#/definitions/date"
        },
        "to": {
          "$ref": "#/definitions/date"
        }
      }
    },
    "producer": {
      "type": "object",
      "required": ["name", "url", "commit", "environment"],
      "additionalProperties": false,
      "properties": {
        "name": {
          "const": "canimcp-probe"
        },
        "url": {
          "type": "string",
          "format": "uri"
        },
        "commit": {
          "type": "string",
          "pattern": "^[0-9a-f]{7,40}$"
        },
        "environment": {
          "$ref": "#/definitions/text"
        }
      }
    },
    "data_statement": {
      "type": "object",
      "required": ["personal_data_stored", "details"],
      "additionalProperties": false,
      "properties": {
        "personal_data_stored": {
          "const": "pseudonymous reporter labels only"
        },
        "details": {
          "$ref": "#/definitions/text"
        }
      }
    },
    "licence": {
      "const": "CC-BY-4.0"
    },
    "shapes": {
      "type": "array",
      "items": {
        "$ref": "#/definitions/shape"
      }
    },
    "clients": {
      "type": "array",
      "description": "One entry per published clientInfo name, across all of its versions. Its reporters count is client-wide and does not say which reporter sent which capability, so it cannot corroborate a single capability. It can only rule corroboration out: reporters 1 means every version came from one label.",
      "items": {
        "$ref": "#/definitions/clientSummary"
      }
    }
  },
  "definitions": {
    "text": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "truncatedString": {
      "type": "object",
      "description": "Stored in place of a string longer than 200 characters.",
      "required": ["_truncated"],
      "additionalProperties": false,
      "properties": {
        "_truncated": {
          "const": true
        }
      }
    },
    "cappedString": {
      "oneOf": [
        {
          "$ref": "#/definitions/text"
        },
        {
          "$ref": "#/definitions/truncatedString"
        }
      ]
    },
    "nullableCappedString": {
      "oneOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/definitions/text"
        },
        {
          "$ref": "#/definitions/truncatedString"
        }
      ]
    },
    "date": {
      "type": "string",
      "format": "date"
    },
    "count": {
      "type": "integer",
      "minimum": 0
    },
    "booleanDistribution": {
      "type": "object",
      "description": "How many encounters had each value, counting only encounters where the fact applies; empty when it applies to none. Never a single majority value.",
      "additionalProperties": false,
      "properties": {
        "true": {
          "type": "integer",
          "minimum": 1
        },
        "false": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "keyPaths": {
      "type": "object",
      "description": "Stands in for a capability value that is not published verbatim: every key path under it, each as a list of key names from the top. The values themselves are never published.",
      "required": ["key_paths"],
      "additionalProperties": false,
      "properties": {
        "key_paths": {
          "type": "array",
          "items": {
            "type": "array",
            "minItems": 1,
            "items": {
              "$ref": "#/definitions/text"
            }
          }
        }
      }
    },
    "truncatedCapabilities": {
      "type": "object",
      "description": "Stored when the capabilities, in the form the probe stores them, exceed 8 KiB. keys lists top-level keys in the order received; a key longer than 200 characters is left out, and the list stops before one more key would take this serialized value over 8 KiB. keys_complete is false when any key was left out.",
      "required": ["_truncated", "keys", "keys_complete"],
      "additionalProperties": false,
      "properties": {
        "_truncated": {
          "const": true
        },
        "keys": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/text"
          }
        },
        "keys_complete": {
          "type": "boolean"
        }
      }
    },
    "capabilities": {
      "description": "The declared capabilities. The top-level keys the MCP specification defines for clients (roots, sampling, elicitation, tasks) are published as sent; experimental, extensions and any other top-level key are replaced by their key paths. null when the client declared none.",
      "oneOf": [
        {
          "type": "null"
        },
        {
          "type": "object",
          "properties": {
            "_truncated": false,
            "roots": {
              "type": "object"
            },
            "sampling": {
              "type": "object"
            },
            "elicitation": {
              "type": "object"
            },
            "tasks": {
              "type": "object"
            }
          },
          "additionalProperties": {
            "$ref": "#/definitions/keyPaths"
          }
        },
        {
          "$ref": "#/definitions/truncatedCapabilities"
        }
      ]
    },
    "acceptDistribution": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "json_and_sse": {
          "type": "integer",
          "minimum": 1
        },
        "json_only": {
          "type": "integer",
          "minimum": 1
        },
        "sse_only": {
          "type": "integer",
          "minimum": 1
        },
        "neither": {
          "type": "integer",
          "minimum": 1
        },
        "absent": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "conveyedDistribution": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "initialize": {
          "type": "integer",
          "minimum": 1
        },
        "request_meta": {
          "type": "integer",
          "minimum": 1
        },
        "protocol_version_header": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "transport": {
      "type": "object",
      "description": "Per-encounter transport facts as distributions. Each is a presence or match fact; no header value other than the protocol revision is kept.",
      "required": [
        "revision_conveyed_by",
        "session_id_echoed",
        "initialized_notification_sent",
        "get_stream_attempted",
        "delete_sent",
        "accepts",
        "origin_header_present",
        "options_preflight_first"
      ],
      "additionalProperties": false,
      "properties": {
        "revision_conveyed_by": {
          "$ref": "#/definitions/conveyedDistribution"
        },
        "session_id_echoed": {
          "$ref": "#/definitions/booleanDistribution"
        },
        "initialized_notification_sent": {
          "$ref": "#/definitions/booleanDistribution"
        },
        "get_stream_attempted": {
          "$ref": "#/definitions/booleanDistribution"
        },
        "delete_sent": {
          "$ref": "#/definitions/booleanDistribution"
        },
        "accepts": {
          "$ref": "#/definitions/acceptDistribution"
        },
        "origin_header_present": {
          "$ref": "#/definitions/booleanDistribution"
        },
        "options_preflight_first": {
          "$ref": "#/definitions/booleanDistribution"
        }
      }
    },
    "methods": {
      "type": "object",
      "description": "For each JSON-RPC method, how many requests carried it and how many distinct reporter labels sent it. The per-method reporters count is what corroborates a feature derived from a method, because two labels that send the same shape need not call the same methods. The names are the client requests and notifications that @modelcontextprotocol/core 2.3.1 defines (ClientRequestSchema and ClientNotificationSchema), plus the tasks extension's requests. Any other method is counted under other, so a client cannot put free text in the report through a method name.",
      "propertyNames": {
        "enum": [
          "initialize",
          "ping",
          "server/discover",
          "completion/complete",
          "logging/setLevel",
          "prompts/get",
          "prompts/list",
          "resources/list",
          "resources/templates/list",
          "resources/read",
          "resources/subscribe",
          "resources/unsubscribe",
          "subscriptions/listen",
          "tools/call",
          "tools/list",
          "notifications/cancelled",
          "notifications/progress",
          "notifications/initialized",
          "notifications/roots/list_changed",
          "tasks/get",
          "tasks/result",
          "tasks/list",
          "tasks/cancel",
          "other"
        ]
      },
      "additionalProperties": {
        "type": "object",
        "required": ["requests", "reporters"],
        "additionalProperties": false,
        "properties": {
          "requests": {
            "type": "integer",
            "minimum": 1
          },
          "reporters": {
            "$ref": "#/definitions/count"
          }
        }
      }
    },
    "shape": {
      "type": "object",
      "required": [
        "shape_id",
        "clientInfo_name",
        "clientInfo_suppressed",
        "clientInfo_version",
        "clientInfo_title",
        "protocol_revision",
        "era",
        "capabilities",
        "methods",
        "transport",
        "fellBackFromModern",
        "encounters",
        "requests",
        "reporters",
        "anonymous_encounters",
        "days_seen",
        "first_seen",
        "last_seen"
      ],
      "additionalProperties": false,
      "properties": {
        "shape_id": {
          "type": "string",
          "pattern": "^[0-9a-f]{16}$",
          "description": "First 16 hex characters of the SHA-256 of the shape's published fields as canonical JSON: every field from clientInfo_name to capabilities. A suppressed name is null there, so the id never hashes it."
        },
        "clientInfo_name": {
          "$ref": "#/definitions/nullableCappedString",
          "description": "null when the client sent no name, or when the name is suppressed."
        },
        "clientInfo_suppressed": {
          "type": "boolean",
          "description": "true when a name was sent but is withheld, because it is neither on the known-client allowlist nor seen from two distinct reporter labels. A suppressed shape withholds its title too, because a title can repeat the name."
        },
        "clientInfo_version": {
          "$ref": "#/definitions/nullableCappedString",
          "description": "Kept when the name is suppressed, so each version is still its own shape. null when the client sent none."
        },
        "clientInfo_title": {
          "$ref": "#/definitions/nullableCappedString"
        },
        "protocol_revision": {
          "type": "string",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
        },
        "era": {
          "enum": ["legacy", "modern"]
        },
        "capabilities": {
          "$ref": "#/definitions/capabilities"
        },
        "methods": {
          "$ref": "#/definitions/methods"
        },
        "transport": {
          "$ref": "#/definitions/transport"
        },
        "fellBackFromModern": {
          "enum": [true, "unknown"],
          "description": "true when a rejected modern request was followed within 60 seconds by an initialize from the same reporter label; otherwise unknown, never false."
        },
        "encounters": {
          "type": "integer",
          "minimum": 1,
          "description": "A legacy session, or one modern request."
        },
        "requests": {
          "type": "integer",
          "minimum": 1,
          "description": "Every HTTP request in those encounters."
        },
        "reporters": {
          "$ref": "#/definitions/count",
          "description": "Distinct reporter labels."
        },
        "anonymous_encounters": {
          "$ref": "#/definitions/count"
        },
        "days_seen": {
          "type": "integer",
          "minimum": 1
        },
        "first_seen": {
          "$ref": "#/definitions/date"
        },
        "last_seen": {
          "$ref": "#/definitions/date"
        }
      },
      "allOf": [
        {
          "if": {
            "properties": {
              "clientInfo_suppressed": {
                "const": true
              }
            },
            "required": ["clientInfo_suppressed"]
          },
          "then": {
            "properties": {
              "clientInfo_name": {
                "type": "null"
              },
              "clientInfo_title": {
                "type": "null"
              }
            }
          }
        }
      ]
    },
    "clientSummary": {
      "type": "object",
      "required": ["clientInfo_name", "reporters", "shape_ids"],
      "additionalProperties": false,
      "properties": {
        "clientInfo_name": {
          "$ref": "#/definitions/cappedString"
        },
        "reporters": {
          "$ref": "#/definitions/count"
        },
        "shape_ids": {
          "type": "array",
          "minItems": 1,
          "uniqueItems": true,
          "items": {
            "type": "string",
            "pattern": "^[0-9a-f]{16}$"
          }
        }
      }
    }
  }
}
```

<!-- schema-sketch:end -->

## Questions for Brandon

Each question has a recommended default. A yes, a no or an amendment per question is enough to proceed.

1. **Staging.** Should observations be staged in a separate generated tree, `data/observations/<id>.yaml`, or in a new field on each cell? _Recommended: a separate generated tree_, so client records stay human-edited and staging can be regenerated or discarded without touching them.
2. **Yes only.** Should observations only ever produce `yes`? _Recommended: yes_, because a missing declaration is not evidence of no support.
3. **The mapping table.** Does each row of the mapping table in section 3 hold? _Recommended: accept every row as proposed_, with `transport.sse` reported only and no rows for `logging.message`, `subscriptions.listen`, `tasks.*` or `skills.*`.
4. **Protocol version.** May an observed protocol revision update a client's top-level `protocolVersion`? _Recommended: forward only_; an observed revision older than the recorded one is flagged, not applied.
5. **Two versions.** Should two client versions count as corroboration only when they come from two distinct reporter labels? _Recommended: yes_; otherwise a maintainer reviews.
6. **Precedence.** Should `observed` never overwrite a `manual`, `submission` or `conformance` cell, replace `apify` and earlier `observed` cells, and flag every disagreement instead of writing it? _Recommended: yes_, matching how the conformance ingester treats human-owned cells.
7. **Anomaly limit.** When one report would promote more than a set number of cells for one client, should the ingester flag it and write none of them? _Recommended: yes, with a limit of 5 cells per client per report_, configurable.
8. **Delivery.** Should canimcp pull the published report, or should the probe push pull requests to canimcp? _Recommended: pull_: a scheduled canimcp workflow fetches the report, so the probe needs no write access to canimcp.
9. **Placeholder conformance cells.** Two `conformance` cells in `data/clients/cursor-vscode.yaml`, `tools.listChanged` and `sampling.createMessage`, carry exactly the values of the example in `docs/conformance-format.md`: `status: no`, `version_tested: "0.47"`, `last_verified: 2026-06-28` and the run URL `https://github.com/blues/canimcp/actions/runs/1234567890`. The nightly ingest workflow falls back to the bundled sample report when it gets no other, which would explain them. Should they be removed, re-verified, or left as they are? _Recommended: remove them back to `unknown`_ unless a real run exists, because they describe the sample fixture, not Cursor.
10. **Label and badge.** Is "Observed (probe)" the right label, and which badge colour? _Recommended: "Observed (probe)" in slate_ (`bg-slate-100 text-slate-800`, with dark-mode variants): a neutral colour that cannot be confused with emerald, which canimcp uses for both the `conformance` badge and `yes` cells, and the text label carries the meaning for colour-blind readers.
11. **Recorded data.** Is the recorded list in section 6 acceptable within the data categories you allowed in #32? It adds the `clientInfo` title, the arrival time, a random observation id, the encounter id the probe mints, the reply facts, and an optional random reporter label to your list. _Recommended: yes_: none of them names a person, and the label is opt-in, chosen by the developer, and the only way to tell reporters apart without storing IP addresses.
12. **Where to track the work.** Should the canimcp-side work get its own issues in blues/canimcp, or stay in #32? _Recommended: stay in #32_, with each upstream pull request starting "Refs blues/canimcp#32".
13. **Hosting.** Is it fine that the endpoint runs on a domain I control rather than under canimcp.dev? _Recommended: yes_. canimcp.dev is on GitHub Pages with DNS at DNSimple, and a Cloudflare Worker on a custom domain needs that domain's zone on Cloudflare, so a canimcp.dev name would mean moving your DNS. It would also put the endpoint's request URIs and client IP addresses in that zone's logs.
