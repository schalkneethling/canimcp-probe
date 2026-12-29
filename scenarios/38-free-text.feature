# Issue #38: https://github.com/schalkneethling/canimcp-probe/issues/38
#
# There is no Cucumber runner. Each scenario names the test that checks it.

Feature: No free text from a single reporter in a published report
  A report is public before anyone reviews it and cannot be retracted. Text a
  client chose is published only when two distinct reporter labels sent it, or
  when it is on an allowlist or is a short, plain version.

  # Test: test/normalise.test.ts, "reduces strings and numbers to their types under %s"
  Scenario Outline: Strings and numbers under a defined key become their types
    Given <key> with listChanged true, a path as a note and a budget of 3
    When it is stored
    Then listChanged is true, the note is "string" and the budget is "number"

    Examples:
      | key         |
      | roots       |
      | sampling    |
      | elicitation |
      | tasks       |

  # Test: test/normalise.test.ts, "keeps booleans, nulls and nesting under the keys the specification defines"
  Scenario: Booleans and nesting are stored as sent
    Given elicitation with form.applyDefaults true and an empty url
    When it is stored
    Then it is stored as sent

  # Test: test/build-report.test.ts, "never publishes a string or number stored before the probe reduced them"
  Scenario: A row stored before this change
    Given a stored row with a path as the value of roots.listChanged
    When the report is built
    Then the report holds "string" in its place

  # Test: test/build-report.test.ts, "publishes every nested key a published MCP revision names, from no label at all"
  Scenario: Keys the specification names, in any published revision
    Given roots.listChanged, which revision 2026-07-28 no longer names
    When the report is built
    Then the key is published

  # Test: test/build-report.test.ts, "withholds and counts any other key under %s that one label sent"
  # and "publishes a nested key two labels sent in the same place"
  Scenario: Any other nested key
    Given a path as a key under roots
    When one label sent it
    Then it is withheld with everything below it, and counted once
    When two labels sent it
    Then it is published

  # Test: test/build-report.test.ts, "keeps an object with a withheld key apart from one sent empty"
  Scenario: A withheld key does not make its object look empty
    Given elicitation with only an unknown key from one label
    And an empty elicitation from another label
    When the report is built
    Then the first is {"_withheld": true} and the second is {}
    And they are two shapes

  # Test: test/build-report.test.ts, "publishes a client on canimcp's list from no label at all, without its title"
  # and "publishes a listed client's title once two labels sent it, for every encounter"
  Scenario: The title of a known client
    Given the client claude-code with a title
    When fewer than two labels sent the title
    Then the title is {"_withheld": true}
    When two labels sent it
    Then the title is published

  # Test: test/build-report.test.ts, "withholds the version %j until two labels sent it"
  Scenario: A version that is not short and plain
    Given the version "1.0 alice@acme"
    When one label sent it
    Then the version is {"_withheld": true}
    When two labels sent it
    Then the version is published

  # Test: test/build-report.test.ts, "publishes the version %j from no label at all"
  # and "publishes every version of the field test from no label at all"
  Scenario: A short, plain version
    Given a version of up to 64 letters, digits and . + _ -
    When the report is built
    Then the version is published

  # Test: test/report-schema.test.ts, "is rejected with a string under a defined capability"
  Scenario: The schema refuses a value that was not reduced
    Given a report with a string other than "string" or "number" under roots
    When it is validated
    Then it is rejected

  # Test: test/privacy.test.ts, "states the types-only rule for strings and numbers, and never says capabilities are stored verbatim"
  # and test/pages/pages.spec.ts, "the privacy notice states retention, backups and publication truthfully"
  Scenario: The documents state the rules
    Given the privacy lists, the pilot spec and the privacy notice
    When they are read
    Then they state these rules
