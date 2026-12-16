# Acceptance criteria for issue #5, "First slice: a modern request observed end
# to end".
#
# There is no Cucumber runner. Each scenario names the test file that checks it.
# Every test runs with `vp test`.

Feature: One modern request observed end to end
  The probe reads the request itself, classifies it with the SDK, keeps only the
  facts on the pilot spec's privacy list, and answers `describe_observation`
  with what it kept.

  # Test: test/worker.test.ts, "describe_observation"
  Scenario: A modern tools/call is served, described and stored
    Given a modern `tools/call` for `describe_observation`
    And it carries `Mcp-Method` and `Mcp-Name` headers
    And its `_meta` names protocol revision `2026-07-28`
    When it is served
    Then the response is 200 with a complete result
    And the tool text has the line "Protocol revision: 2026-07-28"
    And the tool text says the headers agree with the body
    And the in-memory store holds one row

  # Test: test/privacy.test.ts, "identifying headers"
  Scenario: Identifying headers are never stored
    Given a request carrying `Authorization`, `Cookie`, `User-Agent`, `X-Forwarded-For` and `CF-Connecting-IP`
    When it is served and the stored row is serialised
    Then none of those header names or their values appears in the row

  # Test: test/privacy.test.ts, "Mcp-Name"
  Scenario: The Mcp-Name value is never stored
    Given `Mcp-Name: file:///home/alice/secret.txt` on a `resources/read` request
    When it is stored
    Then the row records only that the header is present and matches the body
    And the string "alice" appears nowhere in the store

  # Test: test/edge.test.ts, "Origin"
  Scenario: A disallowed Origin is refused and not stored
    Given a request with `Origin: https://evil.example`
    And an allowed hostname list without `evil.example`
    When it is served
    Then the response is 403 with a JSON-RPC error body
    And the row records `origin: rejected`
    And the string "evil.example" appears nowhere in the store

  # Test: test/edge.test.ts, "body cap"
  Scenario Outline: The body cap is 64 KiB
    Given a POST body of <size> bytes of valid JSON
    When it is posted
    Then the response is <status>
    And no body text is retained

    Examples:
      | size  | status                      |
      | 65536 | served normally             |
      | 65537 | 413 with a JSON-RPC body    |

  # Test: test/edge.test.ts, "chunked"
  Scenario: A chunked body over the cap is refused
    Given a chunked POST of 65,537 bytes with no `Content-Length`
    When it is posted
    Then the response is 413

  # Test: test/edge.test.ts, "parse error"
  Scenario Outline: An unparseable body is answered by the probe
    Given a POST with <body>
    When it is posted
    Then the response is 400 with code -32700
    And the request is recorded as a reject
    And the SDK handler is not called

    Examples:
      | body                    |
      | the body `{"jsonrpc":`  |
      | an empty body           |

  # Test: test/worker.test.ts, "unsupported version"
  Scenario: An unsupported modern version is recorded in two places
    Given a modern request naming version `1999-01-01`
    When it is served
    Then the response is 400 with -32022
    And the row holds `1999-01-01` as its protocol revision
    And the row holds -32022 in its reply
    And the classification is the SDK's, unchanged

  # Test: test/normalise.test.ts, "caps"
  Scenario: Long strings and large capabilities are truncated
    Given a `clientInfo.name` of 201 characters
    And capabilities of 8 KiB + 1 byte
    When they are stored
    Then the name is stored as {"_truncated": true}
    And the capabilities are stored as {"_truncated": true, "keys": [...], "keys_complete": true}

  # Test: test/normalise.test.ts, "strings inside capabilities"
  Scenario: A long string inside capabilities is capped like any other string
    Given capabilities with a 201-character string nested inside `experimental`
    When they are stored
    Then that string is stored as {"_truncated": true}
    And the rest of the capabilities are stored as sent

  # Test: test/normalise.test.ts, "keys_complete"
  Scenario: Over-long and overflowing keys make the key list incomplete
    Given capabilities over 8 KiB with 41 top-level keys of 200 characters
    And one key of 201 characters
    When they are stored
    Then the 201-character key is left out
    And the key list stops before its serialised value passes 8 KiB
    And `keys_complete` is false

  # Test: test/normalise.test.ts, "clientInfo"
  Scenario: A missing clientInfo differs from an empty one
    Given a modern request without `clientInfo`
    And another with `clientInfo: {}`
    When each is normalised
    Then the first records client info as not supplied
    And the second records it as supplied with every field not supplied

  # Test: test/normalise.test.ts, "shape id"
  Scenario: Key order does not change the shape id
    Given two requests whose capabilities differ only in key order
    When they are normalised
    Then their shape ids are equal
    And a one-key difference gives different ids

  # Test: test/edge.test.ts, "routing"
  Scenario Outline: The edge answers what is not an MCP POST
    Given <request>
    When it is served
    Then the response is <response>

    Examples:
      | request                     | response                    |
      | a request to `/unknown`     | 404 with a -32601 body      |
      | a POST with `text/plain`    | 415                         |
      | a GET to `/mcp`             | 405 with `Allow: POST`      |

  # Test: test/edge.test.ts, "preflight"
  Scenario Outline: CORS preflight follows the Origin allowlist
    Given an `OPTIONS` preflight from <origin>
    When it is served
    Then the response is <response>

    Examples:
      | origin                 | response                                          |
      | an allowed hostname    | 204 with the CORS headers ADR-0001 evidence 6 set |
      | a disallowed hostname  | 403 with no CORS headers                          |

  # Test: test/tool-text.test.ts
  Scenario: The tool text survives markdown renderers
    Given any observation
    When the tool text is built
    Then it has one "Label: value" pair per line
    And no run of spaces aligns anything
    And it has no markdown table syntax

  # Test: test/privacy.test.ts, "pilot spec lists"
  Scenario: The code's privacy lists are the pilot spec's
    Given the recorded and not-recorded lists in src/privacy-lists.json
    When they are compared with the pilot spec, section 6
    Then they match item for item
