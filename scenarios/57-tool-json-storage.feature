# Issue #57: https://github.com/schalkneethling/canimcp-probe/issues/57
#
# There is no Cucumber runner. Each scenario names the test that checks it.

Feature: The tool's JSON says what became of the observation
  Some clients show only the tool's JSON, not its text. Someone using one can
  still see whether the observation was stored, and how to delete it.

  # Test: test/worker.test.ts, "gives the storage outcome and the deletion command as JSON too"
  Scenario: A stored observation
    Given a client that shows only the JSON
    When the tool answers
    Then storage.status is "stored" and storage.message gives the retention in days
    And storage.deleteCommand is the command in the text
    And the stored row has no storage field

  # Tests: test/tool-text.test.ts, "gives the JSON the same facts as the text", and
  # test/resilience.test.ts, for the JSON the server sends
  Scenario Outline: An observation that may not have been stored
    Given a storage outcome of <status>
    When the tool answers
    Then storage.message is the Retention line of the text
    And storage.deleteCommand is the command in the text

    Examples:
      | status      |
      | failed      |
      | after-reply |

  # Test: test/limits.test.ts, "says so in the JSON too, with no command"
  Scenario: A request a daily cap refused
    Given a daily cap that is reached
    When the tool answers
    Then storage.status is "capped"
    And storage.deleteCommand is null
