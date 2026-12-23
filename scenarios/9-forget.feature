# Acceptance criteria for issue #9, "Self-service deletion with /forget".
#
# There is no Cucumber runner. Each scenario names the test that checks it.

Feature: A developer deletes their own rows without signing in
  Knowing an observation id, or a reporter label, is what allows a deletion.
  The route answers every miss the same way, so it never says whether an id or
  a label was close, malformed or simply unknown.

  # Test: test/forget.test.ts, "deletes exactly the observation the tool named"
  Scenario: Deleting one observation
    Given an observation id returned by the tool
    When it is posted to /forget
    Then the response is 204
    And exactly that row is gone

  # Test: test/forget.test.ts, "deletes every row of a reporter label and no other"
  Scenario: Deleting everything a reporter label sent
    Given a reporter label with three rows
    When it is posted to /forget
    Then the response is 204
    And all three rows are gone
    And rows of other labels remain

  # Test: test/store-contract.test.ts, "forgets a label's daily count with its rows"
  Scenario: The label itself is forgotten too
    Given a reporter label with rows from today
    When the label is posted to /forget
    Then the daily count that holds the label is deleted as well

  # Test: test/store-contract.test.ts, "forgets a label's counts from every day, as after a missed purge, and no other scope's"
  Scenario: Counts a missed purge left behind
    Given a reporter label with daily counts from several earlier days
    When the label is posted to /forget
    Then all of its counts are deleted
    And the global counts and other labels' counts remain

  # Test: test/forget.test.ts, "answers an unknown id, a malformed id and a label with no rows identically"
  Scenario: A miss reveals nothing
    Given an unknown id, a malformed id, and a label with no rows
    When each is posted to /forget
    Then all three return the same 404 body

  # Test: test/forget.test.ts, "refuses a body it cannot read as one deletion request, and deletes nothing"
  Scenario: An unusable body
    Given a body over 1 KiB, or a body that is not JSON
    When it is posted to /forget
    Then the response is 400
    And nothing is deleted

  # Test: test/forget.test.ts, "answers 429 when the limiter denies the address, and deletes nothing"
  Scenario: The rate limiter stands in front of the route
    Given a limiter that denies the address
    When a request reaches /forget
    Then the response is 429
    And nothing is deleted

  # Test: test/forget.test.ts, "still deletes for an address whose MCP requests are over the limit"
  Scenario: A busy MCP client does not block a deletion
    Given an address whose MCP requests are answered with 429
    When it posts a stored observation id to /forget
    Then the response is 204

  # Test: test/forget.test.ts, "deletes nothing while the limiter is failing, because no cap bounds deletions"
  Scenario: A failing rate limiter stops deletions
    Given a limiter that throws
    When a request reaches /forget
    Then the response is 503 with Retry-After: 60
    And nothing is deleted

  # Test: test/forget.test.ts, "gives a curl command in the tool text whose body deletes the observation"
  Scenario: The tool gives the exact command
    Given the text describe_observation returned
    When the body of its curl command is posted to the command's URL
    Then the observation is deleted
