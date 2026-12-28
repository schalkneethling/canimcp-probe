# Issue #13: https://github.com/schalkneethling/canimcp-probe/issues/13
#
# There is no Cucumber runner. Each scenario names the test that checks it, in
# test/export-report.test.ts, in a comment above the scenario.

Feature: Exporting the observation report
  A weekly workflow turns the stored rows into a report and opens a pull
  request with it. Its log is public, so it never prints a row.

  # Test: "turns the fixture dump into the golden report, byte for byte"
  Scenario: The fixture dump gives the golden report
    Given the fixture dump, with the wrangler call stubbed
    When the export runs
    Then the output equals the committed golden report byte for byte

  # Test: "keeps the marker out of its output, and the marker is in the rows it read"
  Scenario: Row content stays out of the log
    Given a row with row-content-marker-77 as its label, client name, title, method and capability key
    When the export script runs
    Then the marker is in neither its output nor the report

  # Tests: "does not quote a row it cannot read" and "reports a wrangler failure by its codes alone"
  Scenario: Row content stays out of the log when the export fails
    Given a row that cannot be parsed, or a wrangler error that quotes a row
    When the export script runs
    Then it exits non-zero and prints a fixed message with no row content

  # Test: "gives a valid report with no shapes when there are no rows"
  Scenario: An empty database
    Given a database result with zero rows
    When the export runs
    Then the report is valid and its shapes array is empty

  # Test: "writes nothing and exits non-zero when the report does not match its schema"
  Scenario: A report that fails validation
    Given rows that give a report the schema refuses
    When the export script runs
    Then it exits non-zero and writes no file

  # Test: "reads every row of the window once, in pages, as it was stored"
  Scenario: More rows than one query returns
    Given more rows in the window than fit in a page
    When the export reads them through wrangler
    Then every row of the window is read once, and no row outside it

  # Test: "skips no row when one it has read is deleted between pages"
  Scenario: A deletion while the export runs
    Given a row that is deleted after the export has read it
    When the export reads the next page
    Then it still reads every other row

  # Test: "covers the UTC days that are complete and that no purge has touched"
  Scenario: Which days a report covers
    Given a retention period of 90 days
    When the export runs
    Then the window is the 89 days that ended yesterday

  # Test: "states the licence and the method, with the data statement"
  Scenario: The reports folder explains itself
    Given reports/README.md
    Then it states CC BY 4.0, the method and 'pseudonymous reporter labels only'

  # Manual: start the workflow from the Actions tab once the token and the
  # setting in docs/runbook.md are in place, and search its log for a label.
  Scenario: The workflow opens a pull request
    Given the workflow runs on main
    Then it opens a pull request that changes only files in reports/
