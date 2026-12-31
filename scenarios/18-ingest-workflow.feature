# Issue #18: https://github.com/schalkneethling/canimcp-probe/issues/18
#
# The code and tests are in blues/canimcp. There is no Cucumber runner. Each
# scenario names the test that checks it, or the manual check where no automated
# test reaches it. The tests are in three files in canimcp's tests/ folder:
#   [find]     find-observation-report.test.ts
#   [ingest]   ingest-observations.test.ts
#   [workflow] ingest-observations-workflow.test.ts

Feature: canimcp ingests the probe's report every week
  A workflow in canimcp fetches the newest merged report, or the one a
  maintainer names, and opens a pull request with what changed. A person always
  decides on the merge.

  # Tests: [find] "fetches the report at the commit in its URL"
  #        [workflow] "finds the report, ingests it, builds, and only then opens the pull request"
  # Manual: start the workflow in blues/canimcp once it is merged there
  Scenario: A maintainer starts it with the URL of a report
    Given the permalink of a report on the probe's main branch
    When the workflow is started by hand with it
    Then the ingester runs and build-data.ts passes
    And a pull request with the label "data:observed" opens from "ingest/observations-<run id>"

  # Test: [find] "fails before it fetches anything, given %s"
  Scenario: The URL is not one of the probe's reports
    Given a URL on another host, in another repository or folder, or not pinned to a full commit hash
    When the workflow is started by hand with it
    Then the run fails before it fetches anything
    And the message names the allowlist

  # Tests: [find] "exits with an error and evaluates nothing when run from a shell with a hostile input"
  #        [workflow] "puts no expression in a shell command"
  Scenario: The input holds shell syntax
    Given the input "https://allowed.example/r.json; echo pwned"
    When the workflow is started by hand with it
    Then no shell evaluates it, and the run fails the allowlist check

  # Test: [find] "refuses a commit that is not on main (%s) and does not read the file"
  Scenario: The commit was never merged
    Given a permalink to a commit in a fork or on an unmerged branch
    When the workflow is started by hand with it
    Then the run fails before it reads the report

  # Test: [find] "takes the newest report on main, pinned to the commit that last changed it"
  Scenario: The weekly run
    Given a newer report on the probe's main branch
    When the scheduled run ingests it
    Then each source it writes is a permalink pinned to a commit on main
    And no source names a branch or the Worker

  # Tests: [find] "skips a report that a pull request already offered, open or closed"
  #        [workflow] "says that nothing changed when the data is the same, whatever else is"
  Scenario: Nothing changed
    Given a report that was already offered in a pull request, or that changes no file
    When the scheduled run finds it
    Then no branch is pushed and no pull request opens
    And the log says that nothing changed

  # Test: [ingest] "refuses one that is older than the newest report ingested, and writes nothing"
  Scenario: An older report
    Given staged observations from a newer report
    When an older report is ingested
    Then the run fails and no file changes

  # Test: [ingest] "refuses a report with no shapes, which would remove every staging file"
  Scenario: An empty report
    Given a report with no shapes
    When it is ingested
    Then the run fails and no staging file is removed

  # Test: [workflow] "says what the reviewer decides, what was not applied, and where the log is"
  Scenario: A promotion needs a decision
    Given a report that produces "[review needed]" lines
    When the pull request opens
    Then its body says that those promotions were not applied
    And it links to the log of the run

  # Tests: [workflow] "requires a report URL and has no default" and "has no path to a bundled fixture"
  #        [find] "fails without a URL instead of choosing a report"
  Scenario: No input
    Given a run started by hand without a URL
    When it runs
    Then it fails, and no fixture is ingested in its place

  # Test: [workflow] "opens a pull request and never merges one or pushes to main"
  Scenario: The workflow never merges
    Given two reporter labels can belong to one person
    When the workflow has opened a pull request
    Then nothing in the workflow merges it, turns on auto-merge or pushes to main
    And a maintainer's review decides
