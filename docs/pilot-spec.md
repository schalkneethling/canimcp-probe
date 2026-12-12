# Pilot spec: a passive MCP client probe for canimcp

This spec answers the six questions in [blues/canimcp#32](https://github.com/blues/canimcp/issues/32) with a concrete choice each, shows a sample observation report built from a real field test, and ends with the questions whose answers change the design. Nothing on the canimcp side starts until Brandon agrees or amends it.

**Status:** draft for review, December 2026. **Evidence:** the SDK spike ([ADR-0001](adr/0001-sdk-strategy.md)) and the field test with released clients ([findings](findings/field-test-2026-12.md)). **Sample:** [`sample-observation-report.json`](sample-observation-report.json), which validates against [`observation-report.schema.json`](observation-report.schema.json).

## How it works, in one paragraph

A developer adds the probe's URL to their MCP client as a remote server, the same way they would add any Streamable HTTP server. The client connects, and the developer asks it to call the probe's one tool, `describe_observation`. The tool replies with what the probe saw: the protocol revision, the `clientInfo` the client sent, its declared capabilities, and a few transport facts. The probe stores the same facts, without anything that identifies the person, and publishes an aggregated report. canimcp reads the report with its own ingest script, the way `scripts/ingest-conformance.ts` reads a conformance report today.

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

| | Conformance harness | Passive probe |
| --- | --- | --- |
| Needs to run the client | yes | no; the user connects it |
| Evidence | behaviour against scenarios | what the client declared and sent |
| Can produce `no` | yes (a failed scenario) | no (a missing capability is not evidence of absence) |
| Covers hosted and desktop clients | only those it can automate | any client that can add a remote server |

The field test showed the value is real. Claude Code 2.1.333 already speaks `2026-07-28` and calls `server/discover`, while canimcp's record for it, at commit `1a5e80c`, gives `protocolVersion: 2025-06-18` and has no `core.*` cells. MCP Inspector 2.19.0 can speak either era, and canimcp has no record for it at all.

## 2. Where does the collector live?

**Decision: the collector lives in this separate repository, [`schalkneethling/canimcp-probe`](https://github.com/schalkneethling/canimcp-probe), and emits a report that canimcp ingests.** This follows Brandon's answer in #32.

There are three reasons. The privacy and retention obligations (a public endpoint, stored rows, a deletion route) stay in the collector's repository, not in canimcp's. The probe runs on Cloudflare Workers with its own deployment and secrets, which canimcp does not need. And canimcp's side stays small: an `observed` provenance, an ingest script and a schema, the same pattern as the conformance ingester.

The canimcp-side work is five pull requests, each small enough to review on its own: the `observed` provenance and labels, the ingest script and staging tree, the build and UI marker for staging evidence, the corroboration gate and promotion, and the ingest workflow.

## 3. Should observed traffic be its own provenance type?

**Decision: yes, a new provenance value `observed`, next to `manual`, `conformance`, `apify` and `submission`.** It marks a cell whose evidence is a client's own declaration seen on the wire, which no existing value describes.

Two rules keep it honest. An observation only ever produces `yes`, because a client that does not declare a capability might still support it. And `observed` never overwrites a cell whose provenance is `manual`, `submission` or `conformance`; a disagreement is flagged for review, the way `ingest-conformance.ts` already flags conflicts with human-owned cells instead of applying them.

### Proposed mapping from protocol facts to canimcp features

These rows are proposals for Brandon to accept, change or drop one by one. They live in canimcp's ingest script, not in the probe's report, so the report stays a record of what was seen and canimcp decides what it means.

| Protocol fact the probe sees | canimcp feature id | Note |
| --- | --- | --- |
| Era `modern` (protocol revision `2026-07-28` in each request's `_meta`) | `core.stateless` | |
| A `server/discover` call | `core.discovery` | |
| A `tools/list` call | `tools.list` | |
| A `tools/call` call | `tools.call` | |
| Any MCP request sent as an HTTP POST | `transport.streamable_http` | |
| Declared `roots` | `roots.list` | |
| Declared `sampling` | `sampling.createMessage` | |
| Declared `sampling.tools` | `sampling.tools` | |
| Declared `elicitation` as an empty object, or with `form` | `elicitation.create` | An empty object means form mode, as canimcp's Apify import already reads it. |
| Declared `elicitation.url` | `elicitation.url` | |
| A GET-first opening in the deprecated HTTP+SSE style | `transport.sse` | **Reported only, never promoted.** The probe answers it with 405, so it shows an attempt, not support. |

The table has no row for `logging.message` or `subscriptions.listen`, because the probe advertises neither, so a client has no reason to use them against it. It has no row for any `tasks.*` feature either. canimcp commit `f7994d7` documents why `tasks` stays unmapped from Apify data, because the capability key it sees does not describe the client-side task features, and the same restraint applies here until Brandon says otherwise.

One detail for the Apify import, which this spec does not change: `scripts/import-apify.ts` maps `elicitation.url` only when the value is `true`. Every client in the field test sent `"url": {}`, an object, so if Apify's data follows the wire format, that check would miss it.

#### Worked example: the Claude Code shape

The sample report's first shape (`e8b57466cdae7d71`) is Claude Code 2.1.333. Its capabilities are `roots`, `elicitation` with `form` and `url`, and the `io.modelcontextprotocol/tasks` extension. It called `server/discover`, `tools/list` and `tools/call`. Under the table above, canimcp's ingest would derive these cells, all `yes` with provenance `observed`:

| Feature | Because |
| --- | --- |
| `core.stateless` | era `modern` |
| `core.discovery` | called `server/discover` |
| `tools.list`, `tools.call` | called both |
| `transport.streamable_http` | sent its requests as POST |
| `roots.list` | declared `roots` |
| `elicitation.create`, `elicitation.url` | declared `elicitation` with `form` and `url` |

The `tasks` extension produces nothing, by the restraint above. None of these cells is canonical yet, because the field test came from one reporter; section 4 says what it takes.

## 4. What corroboration is required, and how can it be gamed?

**Decision: an observation reaches canonical data only with two observations from two distinct reporter labels, or with a maintainer's review in the pull request; until then it stays in a staging layer.** This is the conservative start Brandon proposed in #32, with one refinement about versions.

A single observation can move a cell from `unknown` to a reported state, shown with a distinct label. Promotion to a canonical `yes` needs the corroboration above. Brandon suggested that two client versions could also count. The recommendation here is narrower: two versions corroborate only when they come from two distinct reporter labels, because one person running two versions is still one source. Otherwise a maintainer reviews.

### What a reporter label is

A reporter label is an optional random string the developer puts in the endpoint path, `/mcp/r/<label>`, matching `^[A-Za-z0-9_-]{8,32}$`. Anything else is treated as no label, and the request is still served. The label is the only thing that tells two reporters apart, because the probe stores no IP address and no User-Agent.

### How it can be gamed, and what limits it

The obvious attack is one person inventing many labels to fake corroboration. Labels are free, so the defence is not the label; it is that canonical data still passes through canimcp's pull-request review, and the published report shows counts a reviewer can judge. Three mechanisms limit cost and noise:

- **Rate limiting** keys on a transient IP-derived value that exists only inside the limiter call and is never stored or logged. The reporter label is a second, narrower key. A limited request gets 429 with `Retry-After: 60` and no stored row.
- **A per-label daily cap** of 500 rows stops one label from flooding the store.
- **A global daily cap** stops storing once reached, while the protocol is still served and the tool says nothing was stored, and it raises one alert line. An attacker can exhaust it, which blocks legitimate observations for the rest of that day. So it protects cost, not data quality.

Signed observations and maintainer-issued labels would raise the bar, and both are listed as follow-ups rather than built now, because Brandon's review is the real gate.

## 5. How are `clientInfo`, identity and version history handled?

**Decision: each combination of `clientInfo` name, version and protocol revision is its own shape, the probe records names exactly as sent, and canimcp decides how a name maps to a client record.** The probe never guesses identity.

### Each version is its own shape

A shape is what one client version declared at one protocol revision. MCP Inspector 1.0.6 and 1.0.9 sent identical capabilities, but they are two shapes, so canimcp can keep a version history and see when a client changed. MCP Inspector 2.19.0 produced two shapes, one per era, because it speaks both.

### Matching names is canimcp's call

The probe publishes a name; canimcp's ingest matches it with the same rule `ingest-conformance.ts` uses, an exact `clientInfo_name`, then an `id`, then a slug. The field test, checked against canimcp at commit `1a5e80c`, found exact matches for `claude-code` and `cursor-vscode`, and none for MCP Inspector under either of its names (`inspector-client` in v1, `mcp-inspector` in v2). That needs a canimcp record or alias, which is Brandon's decision.

### Proxy identities

A proxy can change the name. `mcp-remote` 0.18.3, in front of Cursor, sent `cursor-vscode (via mcp-remote 0.18.3)`: the end client's name with the proxy's name and version appended. It also opened a connection of its own as `mcp-remote-fallback-test` 0.0.0 before each real session. The recommendation is that canimcp strips a trailing ` (via mcp-remote <version>)` before matching, and ignores `mcp-remote-fallback-test`, which is a connectivity check rather than a client. Inspector v1's proxy forwarded the browser's `inspector-client` name unchanged.

### SDK default names and missing `clientInfo`

No released client in the field test sent an SDK default name or omitted `clientInfo`. Both will happen. A missing `clientInfo` is recorded as absent, not as an empty string, and a shape whose name is not yet publishable (see below) is published with its name withheld.

### Which names are published

A name appears in the public report only if it is on a known-client allowlist (canimcp's client names and ids) or was seen from at least two distinct reporter labels. Otherwise the shape is published with `clientInfo_suppressed: true`; its version stays, so each version is still its own shape. The shape id is computed over the published fields only, so it never hashes a withheld name. This keeps a one-off name, such as an internal tool's, out of the public report.

### What privacy costs identity

Because the User-Agent is never stored, the probe cannot always tell two releases of a client apart. Cursor 3.34.14 sent `clientInfo.version` `1.0.0`, and only its User-Agent named the app version. If Cursor keeps that value across releases, the probe sees one shape where there were several. That is an accepted cost of not storing the User-Agent.

## 6. What does the collector avoid retaining?

**Decision: the probe stores the protocol facts Brandon listed and nothing that identifies a person, except an optional reporter label the developer chooses; rows are deleted after 90 days, and a developer can delete their own rows at any time.**

### What is recorded

These are copied verbatim into issue #5, which implements them.

```
Recorded for each observation:
- protocol revision, as sent
- clientInfo name, version and title
- declared capabilities, verbatim
- header presence and match facts (whether a header was present, and whether it matched the body), never the header value
- the JSON-RPC method
- the date and time the request arrived
- an optional reporter label, from the endpoint path
- a random observation id
Every stored string is capped at 200 characters.
Capabilities are capped at 8 KiB. Over the cap, the stored value is {"_truncated": true} plus the list of top-level keys.
```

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

Rows are purged after 90 days. A developer can delete one observation by its id, or all rows for their reporter label, with a `POST /forget` request; the tool's reply gives the exact `curl` command. Published reports are aggregates and cannot be retracted, and the privacy notice says so.

### The report's data statement

The reporter label is a persistent pseudonymous identifier: it links a person's observations to each other, even though it does not name them. So the report's data statement says:

```
personal_data_stored: 'pseudonymous reporter labels only'
```

It never claims nothing personal is stored.

### Extension and experimental capabilities

The probe database stores capabilities verbatim, capped at 8 KiB. The published report includes only the key paths of `experimental` and `extensions`, never their values, because those values are free-form and can carry vendor detail. In the sample, Claude Code's `extensions` is published as `{"key_paths": [["io.modelcontextprotocol/tasks"]]}`.

## The dual-era blind spot

**A client that supports both protocol eras stays modern against the probe, so the probe never sees its legacy declaration or its fallback behaviour.** The probe answers `server/discover`, so a dual-era client has no reason to fall back.

The field test showed it. MCP Inspector 2.19.0 with `--protocol-era auto` called `server/discover`, got an answer, and stayed modern for the whole session. Only a second run in its default legacy mode showed the legacy path. For this client the capabilities were identical in both runs, so the blind spot hid the era, not the capabilities, but that will not hold for every client.

**Follow-up: a legacy-only endpoint path**, for example `/mcp/legacy`, which answers `server/discover` as an unsupported method, so a dual-era client falls back and the probe records both its eras and the fallback.

A second gap has the same root. Clients that speak only the older HTTP+SSE transport open with a GET, receive 405, and give up, so the probe sees an attempt and nothing else. That is why `transport.sse` is reported only.

## Alternatives considered

**A no-storage echo probe.** The probe would store nothing, and the developer would paste the tool's reply into canimcp's existing [support report form](https://github.com/blues/canimcp/issues/new?template=client-support-report.yml). It is the most private option, and it loses for three reasons. Nothing is counted, so corroboration can never come from observations, only from review. There is no version history, because each paste is a single snapshot. And it is manual and lossy: a person retypes or trims a capabilities object, and most never submit at all.

**Extending the conformance harness.** It would keep one ingest path, but the harness needs clients it can run, which is the limit the probe exists to get around.

**Active probing of clients.** Testing clients from the outside means installing and driving each one, which is expensive for desktop clients and impossible for hosted ones.

**Logging at the edge instead of in the Worker.** Platform request logs record request metadata the probe has no control over, such as URLs and client addresses, which contradicts the never-recorded list. The probe writes its own rows from an allowlist instead.

## The sample report

[`sample-observation-report.json`](sample-observation-report.json) was built by hand from the field-test logs, applying the rules above, and validates against the schema sketch below. Every shape came from the field test:

| Shape id | Client that produced it | Version | Revision | Name in the report |
| --- | --- | --- | --- | --- |
| `e8b57466cdae7d71` | Claude Code | 2.1.333 | `2026-07-28` | published (`claude-code`) |
| `6cd0b5a4f915dfd6` | Cursor 3.34.14 | 1.0.0 | `2025-11-25` | published (`cursor-vscode`) |
| `18da0ac899a2fb2b` | Cursor 3.34.14 through `mcp-remote` 0.18.3 | 1.0.0 | `2025-11-25` | suppressed |
| `13884ff4ea9d3e00` | MCP Inspector, Via Proxy | 1.0.6 | `2025-11-25` | suppressed |
| `e767aded99d9f4de` | MCP Inspector, Via Proxy | 1.0.9 | `2025-11-25` | suppressed |
| `779c2c9759b90f5e` | MCP Inspector, legacy era | 2.19.0 | `2025-11-25` | suppressed |
| `181dcd5ccd18b483` | MCP Inspector, `--protocol-era auto` | 2.19.0 | `2026-07-28` | suppressed |
| `4f15f5d3c46ce3e8` | `mcp-remote`'s connectivity check | 0.0.0 | `2025-11-25` | suppressed |

Every name except `claude-code` and `cursor-vscode` is suppressed, because those two are the only ones on canimcp's client list, and the field test had no reporter labels, so no name reached two. That is the publication rule working as designed: MCP Inspector would be published once canimcp has a record for it or two people report it. The owner agreed that Claude Code, Cursor and MCP Inspector may be named here, and `mcp-remote` is named in the issue itself.

The counts are small and honest: one reporter, no labels, one day. No shape is corroborated.

### Schema sketch

Issue #12 turns this sketch into schema version 1. The sample validates against it with Ajv (draft-07, `allErrors`, strict mode): `npm run validate` in [`tools/spec-checks`](../tools/spec-checks). The same JSON is in [`observation-report.schema.json`](observation-report.schema.json), and a test checks the two copies are identical.

<!-- schema-sketch:start -->
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "https://github.com/schalkneethling/canimcp-probe/blob/main/docs/observation-report.schema.json",
  "title": "canimcp-probe observation report (sketch)",
  "description": "Sketch for the pilot spec (issue #3). Issue #12 turns it into report schema v1. One report covers one observation window and lists one entry per published shape. It holds no canimcp feature ids: mapping protocol facts to features is canimcp's ingest step.",
  "type": "object",
  "required": [
    "report_format",
    "generated_at",
    "observation_window",
    "producer",
    "data_statement",
    "shapes",
    "clients"
  ],
  "additionalProperties": false,
  "properties": {
    "report_format": {
      "const": "canimcp-probe-observation-report/0.1-sketch"
    },
    "generated_at": {
      "type": "string",
      "format": "date-time"
    },
    "observation_window": {
      "type": "object",
      "required": [
        "from",
        "to"
      ],
      "additionalProperties": false,
      "properties": {
        "from": {
          "type": "string",
          "format": "date"
        },
        "to": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "producer": {
      "type": "object",
      "required": [
        "name",
        "url",
        "commit",
        "environment"
      ],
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
          "$ref": "#/definitions/shortString"
        }
      }
    },
    "data_statement": {
      "type": "object",
      "required": [
        "personal_data_stored",
        "details"
      ],
      "additionalProperties": false,
      "properties": {
        "personal_data_stored": {
          "const": "pseudonymous reporter labels only"
        },
        "details": {
          "$ref": "#/definitions/shortString"
        }
      }
    },
    "shapes": {
      "type": "array",
      "items": {
        "$ref": "#/definitions/shape"
      }
    },
    "clients": {
      "type": "array",
      "description": "One entry per published clientInfo name, across all of its versions, so a consumer can apply the rule that two versions corroborate only when they come from two distinct reporter labels.",
      "items": {
        "$ref": "#/definitions/clientSummary"
      }
    }
  },
  "definitions": {
    "shortString": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "date": {
      "type": "string",
      "format": "date"
    },
    "count": {
      "type": "integer",
      "minimum": 0
    },
    "distribution": {
      "type": "object",
      "description": "How many encounters had each value. Never a single majority value.",
      "minProperties": 1,
      "additionalProperties": {
        "type": "integer",
        "minimum": 1
      }
    },
    "yesNo": {
      "allOf": [
        {
          "$ref": "#/definitions/distribution"
        },
        {
          "type": "object",
          "propertyNames": {
            "enum": [
              "yes",
              "no",
              "not_applicable"
            ]
          }
        }
      ]
    },
    "publishedClientInfo": {
      "type": "object",
      "required": [
        "name",
        "version"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "$ref": "#/definitions/shortString"
        },
        "version": {
          "$ref": "#/definitions/shortString"
        },
        "title": {
          "$ref": "#/definitions/shortString"
        }
      }
    },
    "suppressedClientInfo": {
      "type": "object",
      "description": "The name and title are withheld because the name is neither on the known-client allowlist nor seen from two distinct reporter labels. The version stays, so each version is still its own shape.",
      "required": [
        "clientInfo_suppressed",
        "version"
      ],
      "additionalProperties": false,
      "properties": {
        "clientInfo_suppressed": {
          "const": true
        },
        "version": {
          "$ref": "#/definitions/shortString"
        }
      }
    },
    "keyPaths": {
      "type": "object",
      "description": "Stands in for the value of an `experimental` or `extensions` capability: every key path under it, each as a list of key names from the top. The values themselves are never published.",
      "required": [
        "key_paths"
      ],
      "additionalProperties": false,
      "properties": {
        "key_paths": {
          "type": "array",
          "items": {
            "type": "array",
            "minItems": 1,
            "items": {
              "$ref": "#/definitions/shortString"
            }
          }
        }
      }
    },
    "truncated": {
      "type": "object",
      "description": "Stored when the verbatim capabilities exceed 8 KiB.",
      "required": [
        "_truncated",
        "top_level_keys"
      ],
      "additionalProperties": false,
      "properties": {
        "_truncated": {
          "const": true
        },
        "top_level_keys": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/shortString"
          }
        }
      }
    },
    "capabilities": {
      "description": "The client's declared capabilities as sent, except that `experimental` and `extensions` are replaced by their key paths.",
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "_truncated": false,
            "experimental": {
              "$ref": "#/definitions/keyPaths"
            },
            "extensions": {
              "$ref": "#/definitions/keyPaths"
            }
          }
        },
        {
          "$ref": "#/definitions/truncated"
        }
      ]
    },
    "transport": {
      "type": "object",
      "description": "Per-encounter transport facts, each given as a count per value. Each fact is a presence or match fact; no header value other than the protocol revision is kept.",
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
          "allOf": [
            {
              "$ref": "#/definitions/distribution"
            },
            {
              "type": "object",
              "propertyNames": {
                "enum": [
                  "initialize",
                  "request_meta",
                  "protocol_version_header"
                ]
              }
            }
          ]
        },
        "session_id_echoed": {
          "$ref": "#/definitions/yesNo"
        },
        "initialized_notification_sent": {
          "$ref": "#/definitions/yesNo"
        },
        "get_stream_attempted": {
          "$ref": "#/definitions/yesNo"
        },
        "delete_sent": {
          "$ref": "#/definitions/yesNo"
        },
        "accepts": {
          "allOf": [
            {
              "$ref": "#/definitions/distribution"
            },
            {
              "type": "object",
              "propertyNames": {
                "enum": [
                  "json_and_sse",
                  "json_only",
                  "sse_only",
                  "neither",
                  "absent"
                ]
              }
            }
          ]
        },
        "origin_header_present": {
          "$ref": "#/definitions/yesNo"
        },
        "options_preflight_first": {
          "$ref": "#/definitions/yesNo"
        }
      }
    },
    "shape": {
      "type": "object",
      "required": [
        "shape_id",
        "clientInfo",
        "protocol_revision",
        "era",
        "capabilities",
        "methods",
        "transport",
        "fell_back_from_modern",
        "encounters",
        "requests",
        "distinct_reporter_labels",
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
          "description": "First 16 hex characters of the SHA-256 of the shape's published fields (clientInfo as published, protocol_revision, era, capabilities) as canonical JSON, so it never hashes a suppressed name."
        },
        "clientInfo": {
          "oneOf": [
            {
              "$ref": "#/definitions/publishedClientInfo"
            },
            {
              "$ref": "#/definitions/suppressedClientInfo"
            }
          ]
        },
        "protocol_revision": {
          "type": "string",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
        },
        "era": {
          "enum": [
            "legacy",
            "modern"
          ]
        },
        "capabilities": {
          "$ref": "#/definitions/capabilities"
        },
        "methods": {
          "$ref": "#/definitions/distribution",
          "description": "How many requests carried each JSON-RPC method."
        },
        "transport": {
          "$ref": "#/definitions/transport"
        },
        "fell_back_from_modern": {
          "enum": [
            "yes",
            "unknown"
          ],
          "description": "yes when a rejected modern request was followed within 60 seconds by an initialize from the same reporter label; otherwise unknown, never no."
        },
        "encounters": {
          "type": "integer",
          "minimum": 1,
          "description": "A legacy session, or one modern request."
        },
        "requests": {
          "type": "integer",
          "minimum": 1
        },
        "distinct_reporter_labels": {
          "$ref": "#/definitions/count"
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
      }
    },
    "clientSummary": {
      "type": "object",
      "required": [
        "name",
        "distinct_reporter_labels",
        "shape_ids"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "$ref": "#/definitions/shortString"
        },
        "distinct_reporter_labels": {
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

1. **Staging.** Should observations be staged in a separate generated tree, `data/observations/<id>.yaml`, or in a new field on each cell? *Recommended: a separate generated tree*, so client records stay human-edited and staging can be regenerated or discarded without touching them.
2. **Yes only.** Should observations only ever produce `yes`? *Recommended: yes*, because a missing declaration is not evidence of no support.
3. **The mapping table.** Does each row of the mapping table in section 3 hold? *Recommended: accept every row as proposed*, with `transport.sse` reported only and no rows for `logging.message`, `subscriptions.listen` or `tasks.*`.
4. **Protocol version.** May an observed protocol revision update a client's top-level `protocolVersion`? *Recommended: forward only*; an observed revision older than the recorded one is flagged, not applied.
5. **Two versions.** Should two client versions count as corroboration only when they come from two distinct reporter labels? *Recommended: yes*; otherwise a maintainer reviews.
6. **Precedence.** Should `observed` never overwrite a `manual`, `submission` or `conformance` cell, with disagreements flagged? *Recommended: yes*, matching how the conformance ingester treats human-owned cells.
7. **Delivery.** Should canimcp pull the published report, or should the probe push pull requests to canimcp? *Recommended: pull*: a scheduled canimcp workflow fetches the report, so the probe needs no write access to canimcp.
8. **Placeholder conformance cells.** Two `conformance` cells in `data/clients/cursor-vscode.yaml` (`tools.listChanged` and `sampling.createMessage`) cite `https://github.com/blues/canimcp/actions/runs/1234567890`, the same placeholder URL as the example in `docs/conformance-format.md`. Should they be removed, re-verified, or left for the precedence flags to surface? *Recommended: remove them back to `unknown`* unless the real run exists, because `observed` cannot overwrite them and Cursor's capabilities were seen on the wire.
9. **Label and badge.** Is "Observed (probe)" the right label, and which badge colour? *Recommended: "Observed (probe)" in teal* (`bg-teal-100 text-teal-800`, with dark-mode variants), which is distinct from the four existing badge colours.
10. **Where to track the work.** Should the canimcp-side work get its own issues in blues/canimcp, or stay in #32? *Recommended: stay in #32*, with each upstream pull request starting "Refs blues/canimcp#32".
11. **Reporter labels.** Is an optional, random reporter label acceptable within the data categories you allowed in #32? *Recommended: yes*: it is opt-in, chosen by the developer, holds no personal detail, and is the only way to tell reporters apart without storing IP addresses.
12. **Hosting.** Would you offer a canimcp.dev subdomain for the endpoint? *Recommended: no*, because a subdomain on your zone would put request URIs and IP addresses in your zone's logs. The endpoint runs on a domain the probe's maintainer controls.
