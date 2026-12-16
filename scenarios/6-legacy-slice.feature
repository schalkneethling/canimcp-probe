# Acceptance criteria for issue #6, "Legacy slice: initialize, the minted
# session correlator, the session join and SSE reply reading".
#
# There is no Cucumber runner. Each scenario names the test that checks it.
# Every test runs with `vp test`.

Feature: A legacy session observed end to end
  A 2025-era client declares itself once, on `initialize`. The probe mints a
  signed Mcp-Session-Id on the InitializeResult, so a later `tools/call` that
  sends the id back can be joined to that declaration. Every request is its own
  row, written once after the reply is known and never updated.

  Background:
    Given the probe signs session ids with the SESSION_ID_KEY secret

  # Test: test/legacy.test.ts, "joins a tools/call that echoes the minted id to its initialize declaration"
  Scenario: The minted id is echoed through the whole sequence
    Given a legacy sequence of initialize, notifications/initialized, tools/list and tools/call describe_observation
    And each request after initialize echoes the minted session id
    When it is served
    Then the tool text names the negotiated version "2025-06-18"
    And the tool text names the client name as sent, "legacy-client"
    And the tool text shows the raw capabilities {"roots":{"listChanged":true}}
    And the tool text says "Echoed session id: yes"
    And the tool text says "Sent notifications/initialized: yes"
    And every row of the sequence carries the same encounter id

  # Test: test/legacy.test.ts, "says the declaration could not be joined when the id was not echoed"
  Scenario: The minted id is not echoed
    Given the same sequence without the session id
    When it is served
    Then the tool text says the declaration could not be joined, and why
    And the tool call's row records the session id header as "absent"

  # Test: test/legacy.test.ts, "records a session id it did not mint as foreign and never keeps its value"
  # Also: test/session-id.test.ts, "reading a session id"
  Scenario: A session id the probe did not mint
    Given a request echoing "Mcp-Session-Id: abc123"
    When it is stored
    Then the row records the session id header as "foreign"
    And the string "abc123" appears nowhere in the store

  # Test: test/legacy.test.ts, "a GET echoing a minted id is answered 405 and becomes a new row of the encounter"
  Scenario: A GET stream request in a minted session
    Given a GET with "Accept: text/event-stream" that echoes a minted session id
    When it is served
    Then the response is 405 with "Allow: POST"
    And a new row records the GET for that encounter
    And no existing row changes

  # Test: test/legacy.test.ts, "a DELETE echoing a minted id is answered 405 and becomes a new row of the encounter"
  Scenario: A DELETE in a minted session
    Given a DELETE echoing a minted session id
    When it is served
    Then the response is 405
    And a new row records the DELETE for that encounter

  # Test: test/legacy.test.ts, "406 on a legacy POST"
  Scenario: A legacy POST that does not accept SSE
    Given a legacy POST with "Accept: application/json" only
    When it is served
    Then the response is 406
    And the row's Accept fact is "json", which records that it did not list text/event-stream

  # Test: test/legacy.test.ts, "reads the negotiated version from the SSE reply of initialize"
  Scenario: The negotiated version comes from the SSE reply
    Given a legacy initialize for "2025-06-18" whose reply is an SSE body
    When it is stored
    Then the row's reply holds "2025-06-18" as the negotiated version

  # Test: test/legacy.test.ts, "stores the raw capabilities of a 2025-11-25 initialize, elicitation: {} included"
  Scenario: An empty elicitation capability is kept as sent
    Given an initialize with protocol version "2025-11-25" and capabilities {"elicitation": {}}
    When it is normalised
    Then the raw object is stored unchanged
    And no meaning is attached to {}

  # Test: test/legacy.test.ts, "the store is only asked to add and read, and no earlier row changes"
  Scenario: Rows are only ever inserted
    Given a legacy session with initialize, notifications/initialized, GET, DELETE and tools/call
    When every request is served
    Then the store receives only add and getEncounter calls
    And no row written earlier has changed

  # Test: test/legacy.test.ts, "no session id is minted"
  Scenario: No id is minted on anything but an InitializeResult
    Given an initialize answered with a JSON-RPC error, or with 406
    When it is served
    Then the response carries no Mcp-Session-Id
