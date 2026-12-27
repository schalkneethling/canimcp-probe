# Issue #15: https://github.com/schalkneethling/canimcp-probe/issues/15
#
# The code and tests are in blues/canimcp. There is no Cucumber runner. Each
# scenario names the canimcp test that checks it.

Feature: canimcp stages what the probe observed
  canimcp turns a probe report into one staging file per client. A maintainer
  can then see the evidence before any of it reaches a client's record.

  # Test: tests/ingest-observations.test.ts, "writes valid staging files, changes no client file, and changes nothing on a second run"
  Scenario: Ingesting the golden report
    Given the probe's golden report
    When it is ingested
    Then data/observations holds one valid file for each matched client
    And each file has one entry per feature and shape
    And no file under data/clients has changed
    And ingesting it again changes nothing

  # Test: tests/ingest-observations.test.ts, "counts a called method by the method's own reporters and a declaration by the shape's"
  Scenario: Telling a claim from behavior
    Given a client that declared roots and called tools/call
    When its report is ingested
    Then the roots.list entry says it comes from a declared capability
    And the tools.call entry says it comes from a called method
    And tools.call counts only the reporters that called it

  # Tests: tests/ingest-observations.test.ts, "maps the declared capabilities" and "maps no feature from a method that has no row"
  Scenario: Facts that say nothing about a feature
    Given a client that called logging/setLevel, subscriptions/listen and tasks/get
    When its report is ingested
    Then it has no entry for logging.message, subscriptions.listen or any tasks feature

  # Test: tests/ingest-observations.test.ts, "exits with an error and leaves the files alone when run from a shell"
  Scenario: A report version canimcp does not know
    Given a report with report_version 2
    When it is ingested
    Then the command fails and names the supported version
    And no file has changed

  # Test: tests/ingest-observations.test.ts, "resolves an alias, and lists an unknown name while the run continues"
  Scenario: A client that uses more than one name
    Given MCP Inspector's record, which lists inspector-client as an alias
    When a report names inspector-client, mcp-inspector and an unknown client
    Then both Inspector names lead to the MCP Inspector file
    And the unknown name is listed as unmatched

  # Test: tests/match-client.test.ts, "gives the conformance ingester aliases too"
  Scenario: Aliases in a conformance report
    Given a conformance report that names a client by an alias
    When it is ingested
    Then it updates that client's record

  # Tests: tests/ingest-observations.test.ts, "strips the suffix mcp-remote adds, and keeps the name as sent in the entry"
  # and "stages nothing about the connection when mcp-remote made it"
  Scenario: A client behind mcp-remote
    Given a shape named "cursor-vscode (via mcp-remote 0.18.3)"
    When the report is ingested
    Then Cursor gets entries for what it declared and called
    But none for Streamable HTTP or modern MCP, because mcp-remote made the connection

  # Test: tests/ingest-observations.test.ts, "ignores mcp-remote's own connectivity check"
  Scenario: mcp-remote's connectivity check
    Given a shape named mcp-remote-fallback-test
    When the report is ingested
    Then it is ignored

  # Test: tests/ingest-observations.test.ts, "lists a shape whose name is withheld as unmatched and stages nothing for it"
  Scenario: A withheld name
    Given a shape whose name the report withholds
    When the report is ingested
    Then the shape is listed as unmatched and has no entry
