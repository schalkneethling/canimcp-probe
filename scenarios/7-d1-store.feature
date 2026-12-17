# Acceptance criteria for issue #7, "D1 store and retention purge".
#
# There is no Cucumber runner. Each scenario names the test that checks it.
# Every test runs with `vp test`, which opens a local D1 database through
# wrangler (test/d1.ts).

Feature: Rows stored in D1 and purged after the retention period
  Each request the probe observes becomes one row in the D1 observations
  table, inserted once and never updated. A daily purge deletes rows older
  than RETENTION_DAYS. The same store tests run against the in-memory and the
  D1 implementations.

  # Test: test/d1-store.test.ts, "joins a legacy encounter the same way the in-memory store does"
  Scenario: A legacy encounter read back from D1
    Given a legacy initialize followed by tools/call with the minted id
    When both are stored in D1
    Then getEncounter returns both rows, initialize first
    And the tool text matches the in-memory result line for line

  # Test: test/store-contract.test.ts, "purges rows received before the cutoff and keeps the rest"
  # Test: test/retention.test.ts, "deletes the 91-day-old row, keeps the 89-day-old one, and logs one line with the count only"
  # Test: test/d1-store.test.ts, "purges rows older than RETENTION_DAYS on its schedule"
  Scenario: The purge deletes only rows past the retention period
    Given rows received 91 days ago and 89 days ago
    When the purge runs with RETENTION_DAYS=90
    Then only the 91-day-old row is deleted
    And the run logs one line holding the deleted count and no row content

  # Test: test/d1-store.test.ts, "still answers when the D1 write throws, and the tool text says storage is unconfirmed"
  # Test: test/resilience.test.ts, "tells a tools/call client its observation was not stored when the write fails, and tries once"
  Scenario: A D1 write that throws
    Given a D1 write that throws
    When a tools/call request is served
    Then the client still receives the protocol response
    And the tool text says the probe could not confirm that it stored the observation
    And the tool text still gives the deletion command, because a rejected write may have committed

  # Test: test/d1-store.test.ts, "changes nothing when it is applied a second time"
  Scenario: The migration applied twice
    Given the migration has been applied and a row stored
    When migrations/0001_init.sql is executed again
    Then the schema and the row are unchanged

  # Test: test/d1-store.test.ts, "issues exactly one INSERT and no UPDATE for a request"
  Scenario: One insert per request
    Given a request that produces a row
    When the D1 adapter is spied on
    Then exactly one INSERT and no UPDATE statement is issued for it

  # Test: test/d1-store.test.ts, "stores none of the never-recorded items, as an export of the rows would show them"
  Scenario: No never-recorded item reaches D1
    Given requests carrying an IP address, a User-Agent, Authorization and Cookie headers, an Origin, a foreign session id and tool arguments
    When every stored row is exported as JSON
    Then none of those values is present

  # Test: test/resilience.test.ts, "stores a tools/call row before the tool answers, with the reply the client gets"
  Scenario: The tool reports the stored row, not a promise to store it
    Given a tools/call describe_observation request
    When the tool answers
    Then its row is already stored, with status 200 and no error code
    And the tool text says the probe stored the observation and deletes it after 90 days

  # Test: test/resilience.test.ts, "records a legacy batch with the reply its client got first, after the reply"
  Scenario: A tools/call inside a legacy JSON-RPC batch
    Given a legacy batch holding describe_observation and a call to an unknown tool
    When it is served
    Then one row is stored, after the reply, with the reply the client got first
    And the tool text says the probe stores the observation after it replies, unless the write fails
