# Issue #46: https://github.com/schalkneethling/canimcp-probe/issues/46
#
# There is no Cucumber runner. Each scenario names the test that checks it, in
# a comment above the scenario.
#
# Brandon asked for the header in blues/canimcp#32: Cloudflare records URLs for
# at least 31 days, and /forget cannot delete from its records.

Feature: Sending the reporter label in a request header
  A client that can set headers sends its label in Reporter-Label, so the label
  is not in the URL. /mcp/r/<label> stays for clients that cannot.

  # Test: test/edge.test.ts, "records a reporter label sent in the Reporter-Label header"
  Scenario: The label comes in the header
    Given a request to /mcp with a valid label in Reporter-Label
    When it is observed
    Then the row carries that label

  # Test: test/edge.test.ts, "treats the header value %j as absent and still serves the request"
  Scenario: A malformed label in the header
    Given a value in Reporter-Label that is not a valid label
    When the request arrives at /mcp
    Then it is served and its row has no label

  # Test: test/edge.test.ts, "uses the header when the path carries another label"
  # and "uses the path when the header's label is malformed"
  Scenario: Both places carry a label
    Given a request whose path carries a valid label
    When Reporter-Label carries another valid label
    Then the row has the header's label
    When Reporter-Label is malformed
    Then the row has the path's label

  # Test: test/limits.test.ts, "counts a label the same in the header and in the path"
  Scenario: The limits do not depend on where the label is
    Given a label that used up its daily cap through the path
    When it is sent in the header
    Then its row is not stored
    And the rate limiter is asked about the same key both times

  # Test: test/forget.test.ts, "deletes rows whose label came in the Reporter-Label header, and ignores that header itself"
  Scenario: Deleting what a label in the header sent
    Given an observation whose label came in the header
    When that label is posted to /forget
    Then the observation is deleted
    And a Reporter-Label header on the deletion request changes nothing

  # Test: test/edge.test.ts, "answers an allowed Origin with 204, the headers ADR-0001 evidence 6 lists and the label header"
  Scenario: A browser client may send the header
    Given a preflight from an allowed origin
    Then the allowed request headers include reporter-label

  # Test: test/tool-text.test.ts, "says when there is no label, era or shape"
  Scenario: The tool says how to send a label
    Given a request with no valid label
    When the tool describes it
    Then the reporter label line names the header and the path

  # Test: test/pages/pages.spec.ts, "the page names the header the probe reads, before the URL with the label in it"
  Scenario: The pages recommend the header
    Given the landing page
    Then it shows the Reporter-Label header before the URL with the label in it
    And the privacy notice says which of the two Cloudflare records
