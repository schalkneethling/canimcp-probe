# Acceptance criteria for issue #14, "Upstream PR 1: `observed` provenance,
# labels and exhaustiveness test".
#
# The code lives in blues/canimcp, so the tests do too. There is no Cucumber
# runner. Each scenario names the canimcp test that checks it, or the manual
# check where no automated test reaches it.

Feature: The observed provenance value in canimcp
  Cells that the probe's observations promote will carry
  `provenance: observed`. This PR adds the value everywhere canimcp lists
  provenance, moves the four label maps into one module, and documents the
  policy before any data uses it.

  # Test: tests/provenance.test.ts, "include observed, which the validator accepts"
  # Test: tests/provenance.test.ts, "reject a misspelled value"
  # Manual: a temporary client file with each value, then `npx tsx scripts/build-data.ts`
  Scenario: The schema accepts observed and rejects a misspelling
    Given a cell with provenance "observed"
    When the build validates the data
    Then validation passes
    And with provenance "observd" it fails

  # Test: tests/provenance.test.ts, "%s has an entry for every value"
  # Test: tests/provenance.test.ts, "match the schema enum and the validator union"
  Scenario: A label map missing a value fails the tests and names the map
    Given the shared provenance module
    When a value is removed from any label map
    Then npm test fails and the message names the map
    And npx astro check fails because the map no longer covers the type

  # Test: tests/provenance.test.ts, "label observed as \"Observed (probe)\" everywhere"
  # Test: tests/provenance.test.ts, "give observed a badge colour outside the status palette and unlike conformance"
  # Manual: `npm run build` with a temporary client that has an observed cell
  Scenario: Observed cells read "Observed (probe)" on every page
    Given a client with an observed cell
    When its client page, the feature page and the cell detail render
    Then each shows "Observed (probe)"
    And the cell detail badge is slate, unlike the status colours and the conformance badge

  # Test: tests/provenance.test.ts, "keep the wording each page used before the maps were shared"
  Scenario: Existing provenance values keep their wording
    Given the four existing provenance values
    When the pages render them
    Then each page shows the same text it showed before the maps moved

  # Manual: read CONTRIBUTING.md
  Scenario: The policy is documented before data uses it
    Given CONTRIBUTING.md
    When it is read
    Then it says observations only produce yes
    And it states the corroboration rule
    And it says observed never overwrites manual, submission or conformance
