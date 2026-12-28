# Acceptance criteria for issue #12, "Aggregation and observation report schema
# v1".
#
# There is no Cucumber runner. Each scenario names the test that checks it.
# "build-report" is test/build-report.test.ts and "report-schema" is
# test/report-schema.test.ts.

Feature: Stored rows become a versioned observation report
  The report states protocol facts only, counts encounters and requests, and
  publishes a client name or a capability key only when it is on an allowlist
  or at least two distinct reporter labels sent it.

  # Test: build-report, "counts encounters, reporters, anonymous encounters and every HTTP request"
  Scenario: A shape counts its encounters, reporters and requests
    Given three sessions with one shape, from two reporter labels and one client with no label
    When they are aggregated
    Then the shape has encounters 3, reporters 2 and anonymous_encounters 1
    And requests counts every HTTP request in the three sessions

  # Test: build-report, "is true when an initialize at %s follows a -32022 at 10:00:00"
  Scenario: An initialize soon after a refused modern request is a fallback
    Given a request refused with -32022 and an initialize 30 seconds later from the same reporter label
    When they are aggregated
    Then the legacy shape has fellBackFromModern true

  # Test: build-report, "is unknown for an initialize %s"
  Scenario Outline: Anything less is unknown, never false
    Given a request refused with -32022 and an initialize <when>
    When they are aggregated
    Then the legacy shape has fellBackFromModern "unknown"

    Examples:
      | when                       |
      | 120 seconds later          |
      | 30 seconds later, no label |

  # Test: build-report, "withholds the name and title of an unknown client seen from one label"
  # and "publishes the name and title of a client seen from two labels, across its versions"
  Scenario: An unknown client's name needs two reporter labels
    Given a client name that is not on the allowlist
    When one reporter label sent it
    Then clientInfo_name and clientInfo_title are null and clientInfo_suppressed is true
    When two reporter labels sent it
    Then the name and title are published

  # Test: build-report, "are equal for shapes that differ only in a suppressed name"
  # and "differ when the published %s differs"
  Scenario: The shape id covers the published fields only
    Given two shapes that differ only in a suppressed client name
    Then their shape ids are equal
    And a difference in any published field from the name to the capabilities changes the id

  # Test: build-report, "publishes an extension id two labels sent, and nothing below it"
  Scenario: An extension's contents are never published
    Given extensions { "io.example/ui": { "secret": "x" } } from two reporter labels
    When the report is built
    Then it contains the key path io.example/ui
    And the string "secret" appears nowhere in it

  # Test: build-report, "withholds and counts a key under %s that one label sent"
  Scenario: An unknown extension key from one label is withheld and counted
    Given the extension keys /Users/alice/acme-billing and io.modelcontextprotocol/tasks from one reporter label
    When the report is built
    Then the first appears nowhere in it, and the shape has withheld_key_paths 1
    And the second is published, because it is on the allowlist

  # Test: build-report, "are distributions, never a majority value".
  # Accept has four values, not two, so its distribution is by preference.
  Scenario: Transport facts are distributions
    Given a shape with an Origin header in 5 encounters and not in 2
    And an Accept header for JSON and SSE in the same 5, and for JSON only in the other 2
    When the report is built
    Then origin_header_present is { true: 5, false: 2 }
    And accepts is { json_and_sse: 5, json_only: 2 }

  # Test: build-report, "gives each method its own reporters count"
  Scenario: Repeated calls from one label are one reporter
    Given two reporter labels with identical declarations, where only the first calls tools/call, twice
    When they are aggregated
    Then the shape has reporters 2
    And tools/call has requests 2 and reporters 1

  # Test: build-report, "credits a call to a reporter only when it came from the session's own label"
  Scenario: A call from another label's session adds no reporter
    Given two labels that each opened a session with the same declaration
    When only the first label calls tools/call, once in each session
    Then tools/call has requests 2 and reporters 1

  # Test: build-report, "counts a request the classifier refused only in requests"
  Scenario: A refused request is no evidence of a method
    Given a legacy session
    When a tools/call the classifier refuses carries that session's id
    Then the shape's requests include it
    And the shape has no tools/call entry

  # Test: build-report, "counts a client's reporters across all of its versions"
  Scenario: A client's reporters are counted across its versions
    Given two versions of one client from one reporter label
    When the report is built
    Then the client's entry has reporters 1 and both shape ids

  # Test: every report in build-report is checked by reportOf;
  # report-schema, "is rejected with another report_version"
  Scenario: The report validates against the committed schema
    Given a built report
    When it is validated with Ajv (draft-07, allErrors, ajv-formats) against schema/observation-report.v1.json
    Then it passes
    And a copy with report_version 2 fails

  # Test: report-schema, "%s is what the Zod definition generates"
  Scenario: The committed schema cannot drift from its source
    Given the Zod definition in src/report/schema.ts
    When its JSON Schema is generated
    Then it equals the committed file and the served file byte for byte

  # Test: report-schema, "is accepted when it is the pilot spec's sample".
  # docs/pilot-spec.md, "Report schema", lists each difference from the sketch.
  Scenario: The pilot spec's sample report validates
    Given docs/sample-observation-report.json
    When it is validated against the generated schema
    Then it passes

  # Test: build-report, "gives an empty, valid report for no rows"
  # and report-schema, "never says that no personal data is stored"
  Scenario: The data statement never claims that nothing personal is stored
    Given a built report and the generated schema
    Then personal_data_stored is "pseudonymous reporter labels only"
    And the word "none" appears in neither

  # Test: report-schema, "is draft-07, with its own URL as its $id"
  # and test/pages/pages.spec.ts, "serves the report schema at its $id"
  Scenario: The served schema's $id is its URL
    When a client requests /schema/observation-report/v1.json
    Then the JSON it gets has that URL as its $id
