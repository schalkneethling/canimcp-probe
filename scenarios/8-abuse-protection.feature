# Acceptance criteria for issue #8, "Abuse protection: rate limits, daily caps,
# and the stored-nothing path".
#
# There is no Cucumber runner. Each scenario names the test that checks it.

Feature: Volume controls that store nothing about a limited client
  A rate limiter keyed on the connecting IP address, and on the reporter label
  when there is one, answers a busy client with 429. The IP address exists
  only inside the limiter call. A daily cap per reporter label and a global
  daily cap stop storing rows once reached, while the protocol is still
  served. The global cap protects cost, not data quality: one attacker can
  exhaust it for everyone until 00:00 UTC.

  # Test: test/limits.test.ts, "answers the third request from one address with 429 and stores no row for it"
  Scenario: A rate-limited request gets 429 and no row
    Given a limiter that denies the third call for one IP-derived key
    When three requests with that key are served
    Then the third receives 429 with Retry-After: 60
    And no row is written for it

  # Test: test/limits.test.ts, "denies 100 requests from one address that each use a different label"
  Scenario: Rotating reporter labels does not bypass the limit
    Given a limiter that denies one IP-derived key
    When 100 requests from that key each use a different reporter label
    Then all 100 are denied

  # Test: test/limits.test.ts, "keys a label on its own counter as well"
  Scenario: One label across many addresses is limited too
    Given a limiter that denies one reporter label
    When requests with that label arrive from two addresses
    Then both are denied

  # Test: test/limits.test.ts, "keeps the IP address out of every row, log line and response"
  Scenario: The IP address appears nowhere
    Given requests that carry an IP address, allowed, rate limited and capped
    When the store, the logs and the responses are searched for it
    Then it appears nowhere

  # Test: test/store-contract.test.ts, "stops storing a label's rows at its daily cap"
  # Test: test/limits.test.ts, "serves the 501st request of a label and says it stored nothing"
  Scenario: The per-label daily cap
    Given a reporter label that already has 500 rows today
    When the 501st request arrives
    Then the protocol response is served
    And no row is written
    And the tool text contains "Stored: no (daily cap)"

  # Test: test/store-contract.test.ts, "stops storing every row at the global cap and starts again the next UTC day"
  # Test: test/limits.test.ts, "raises one fixed alert line when the global cap is reached"
  Scenario: The global daily cap
    Given the global daily count is at its cap
    When a request arrives
    Then the protocol response is served
    And nothing is stored
    And the alert function is called once, with fixed text and no row content
    And the next day's bucket, from 00:00 UTC, starts at zero

  # Test: test/d1-store.test.ts, "writes no more D1 rows per stored request, stored and later purged, than the free plan allows at the global cap"
  Scenario: The global cap fits the free plan's daily D1 writes
    Given the configured global cap
    When it is multiplied by the D1 rows one request writes when it is stored and when it is purged
    Then the product does not exceed the free plan's 100,000 rows written a day

  # Test: test/store-contract.test.ts, "counts nothing for a new label once the global cap is reached"
  Scenario: Inventing labels after the global cap writes nothing
    Given the global daily count is at its cap
    When requests arrive with new reporter labels
    Then no daily count is written for them

  # Test: test/limits.test.ts, "keys an IPv6 address on its /64 prefix, so rotating within one /64 does not escape"
  Scenario: Rotating IPv6 addresses within one /64 does not bypass the limit
    Given requests from different addresses in one IPv6 /64
    Then the limiter sees one key for all of them

  # Test: test/limits.test.ts, "refuses every request with 500 when the Worker has no rate limiter binding"
  Scenario: A Worker without its rate limiter refuses requests
    Given the Worker has no PROBE_RATE_LIMITER binding
    When a request arrives
    Then it receives 500 and nothing is stored
