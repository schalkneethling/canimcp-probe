# Acceptance criteria for issue #3, "Pilot spec and sample observation report
# for canimcp#32".
#
# There is no Cucumber runner. Each scenario names the Vitest check in
# tools/spec-checks that automates it (run `npm test` there), or says how to
# check it by hand.

Feature: Pilot spec and sample observation report for blues/canimcp#32
  The spec answers Brandon's six questions with concrete choices, the sample
  report comes from the field test, and the drafted comment asks him exactly
  the questions whose answers change the design.

  # Test: test/spec.test.ts > "the pilot spec's six questions".
  # Manual check: read only the first sentence under each numbered heading.
  Scenario: Each question from #32 opens with its decision
    Given the spec docs/pilot-spec.md
    When a reader who has not seen the plan reads it
    Then each of the six questions from #32 has its own heading
    And the first sentence under each heading states the decision

  # Test: test/report.test.ts > "validates against the schema sketch with Ajv (draft-07, allErrors)"
  # and "names the client behind every shape in the spec, and marks suppressed shapes".
  # Command: `npm run validate` in tools/spec-checks.
  # Manual check: that each shape and its counts came from the field-test logs
  # (docs/findings/field-test-2026-12.md); no test can see those logs.
  Scenario: The sample report validates and every shape is accounted for
    Given the sample report docs/sample-observation-report.json
    When it is validated with Ajv (draft-07, allErrors) against the schema sketch in the spec
    Then it passes
    And every shape in it came from the field test, with the producing client named in the spec or marked as suppressed

  # Test: test/report.test.ts > "has a data statement of pseudonymous reporter labels only, and the string none nowhere"
  # and test/spec.test.ts > "states the data statement as pseudonymous reporter labels only".
  Scenario: The data statement never claims that nothing personal is stored
    Given the report's data statement
    When it is searched for personal_data_stored
    Then the only value present is 'pseudonymous reporter labels only'
    And the string 'none' appears nowhere

  # Test: test/report.test.ts > "publishes only the key paths of extensions and experimental capabilities"
  # and test/report.test.ts > "rejects an extensions value published verbatim instead of as key paths".
  Scenario: Extension capabilities are published as key paths only
    Given the sample report
    When a shape's capabilities include an extensions key
    Then only the key path appears in the report, not the nested value

  # Test: test/spec.test.ts > "the privacy section".
  Scenario: The privacy section holds two copyable lists and the caps
    Given the privacy section of the spec
    When it is read
    Then it holds one list of recorded fields and one list of never-recorded items, as plain text a developer can copy
    And it states the 200-character and 8 KiB caps and the {"_truncated": true} rule

  # Test: test/spec.test.ts > "the dual-era blind spot".
  Scenario: The dual-era blind spot has its own section
    Given the spec
    Then it has a section named for the dual-era blind spot
    And that section names the legacy-only endpoint path as a follow-up

  # Test: test/spec.test.ts > "the mapping table".
  Scenario: The mapping table leaves out unadvertised and task features
    Given the mapping table in the spec
    Then it contains no row for logging.message, subscriptions.listen or any tasks.* feature
    And transport.sse is marked reported only

  # Manual check: the drafted comment for blues/canimcp#32 is kept outside
  # this repository, because the owner posts it. Before posting, compare its
  # questions and recommended defaults with "Questions for Brandon" in the spec.
  Scenario: The drafted comment asks every question with a default
    Given the drafted comment for blues/canimcp#32
    Then it lists every question for Brandon from the spec with its recommended default
    And it asks for a yes, no or amendment per question

  # Manual check: the pull request description lists every command run, each
  # noted as run once.
  Scenario: The pull request lists every command run
    Given the pull request for issue #3
    Then it lists every command run, such as the Ajv validation, each noted as run once
