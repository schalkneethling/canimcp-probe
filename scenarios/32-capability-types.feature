# Acceptance criteria for issue #32, "Store only value types under unknown
# capability keys".
#
# There is no Cucumber runner. Each scenario names the test that checks it.

Feature: Only value types under capability keys the specification does not define
  Under `experimental`, `extensions` and any other top-level capability key
  the MCP specification does not define, the probe keeps each value's JSON
  type name, never the value. Keys and nesting stay, because the report
  publishes key paths. The keys the specification defines (`sampling`,
  `elicitation`, `roots`, `tasks`) are stored as sent, with each string
  capped at 200 characters.

  # Test: test/normalise.test.ts, "keeps only each value's type under extensions"
  Scenario: Values under extensions become their types
    Given capabilities with extensions holding a path, a port, a flag, a null and a list
    When they are stored
    Then each value is replaced by "string", "number", "boolean" or "null"
    And the list keeps its length, with each item replaced by its type

  # Test: test/normalise.test.ts, "reduces %s the same way"
  Scenario Outline: experimental and an undefined key are reduced the same way
    Given the same values under <key>
    When they are stored
    Then each value is replaced by its type

    Examples:
      | key          |
      | experimental |
      | vendorThing  |

  # Test: test/normalise.test.ts, "keeps the capabilities the specification defines as sent"
  Scenario: Defined capabilities are stored as sent
    Given roots with listChanged true and elicitation with form and url
    When they are stored
    Then they are stored as sent

  # Test: test/normalise.test.ts, "caps a long string at any depth inside a defined capability"
  Scenario: A long string under a defined key is still capped
    Given a string of 300 characters under sampling
    When it is stored
    Then it is stored as {"_truncated": true}

  # Test: test/normalise.test.ts, "measures the typed form, so a long value no longer forces a key list"
  Scenario: The 8 KiB cap measures the stored form
    Given capabilities over 8 KiB as sent whose typed form fits
    When they are stored
    Then the typed form is stored whole, not the key list

  # Test: test/worker.test.ts, "shows a type name, never the string a client put under extensions"
  Scenario: The tool reply shows the stored form
    Given an observation with a string under extensions
    When the tool replies
    Then the reply shows the type name
    And the original string appears nowhere in the reply or the stored row

  # Test: test/privacy.test.ts, "states the types-only rule and never says capabilities are stored verbatim"
  # Test: tools/spec-checks/test/spec.test.ts, "holds exactly the plain list of recorded fields, with the caps and the truncation rule"
  Scenario: No document says capabilities are stored verbatim
    Given the privacy lists and the pilot spec
    When they are read
    Then neither says capabilities are stored verbatim
    And the list the code uses states the types-only rule
