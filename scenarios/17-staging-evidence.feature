# Issue #17: https://github.com/schalkneethling/canimcp-probe/issues/17
#
# The code and tests are in blues/canimcp. There is no Cucumber runner. Each
# scenario names the test in canimcp's tests/observed.test.ts that checks it, or
# the manual check where no automated test reaches it.

Feature: canimcp shows what the probe saw before anyone confirms it
  A staged observation is not enough to say that a client supports a feature,
  but it is worth showing. The cell stays "unknown" and gets a marker, and its
  detail lists the evidence.

  # Tests: "holds the staged evidence and leaves the status unknown" and "has nothing for a client without a staging file, and changes no cell"
  Scenario: The bundle
    Given a client with a staging file and an unknown cell
    When the bundle is built
    Then the cell's status is still "unknown"
    And observed[client][feature] holds the staged entries and the report link

  # Test: "marks an unknown cell that has staged evidence"
  # Manual: measure the outline against the cell's background in light and dark
  Scenario: The marker on the matrix page
    Given an unknown cell with staged evidence
    When the matrix renders
    Then the cell has a dashed outline, so the marker does not depend on color
    And the outline has at least 3:1 contrast in the light and the dark scheme
    And the cell's accessible name ends with "observed, not corroborated"

  # Test: "leaves every other cell as it is, known cells with evidence included"
  Scenario: A cell that is already known
    Given a cell that says "yes" or "no"
    And staged evidence for it
    When the matrix renders
    Then the cell has no marker

  # Tests: "shows the evidence of each shape and links to the pinned report" and "says in words that %s is behavior"
  # Manual: click a marked cell on the built site and read the panel
  Scenario Outline: The cell's detail
    Given an unknown cell whose evidence is a <kind>
    When its detail opens
    Then it says "<words>"
    And it shows the request and reporter counts, the version and the protocol revision
    And it links to the report, pinned to a commit

    Examples:
      | kind                | words                                      |
      | declared_capability | Declared capability (a claim)              |
      | called_method       | Method the client called (behavior)        |
      | request_format      | Format of the client's requests (behavior) |

  # Test: "does not repeat text that is not a version"
  Scenario: Free text where a version belongs
    Given staged evidence whose version is a sentence
    When its detail opens
    Then it says "Not a version number" and does not show the sentence

  # Test: "says when the protocol revision belongs to the connection of mcp-remote"
  Scenario: A client that connected through mcp-remote
    Given staged evidence that came through mcp-remote
    When its detail opens
    Then the protocol revision is labeled as mcp-remote's

  # Manual: build with staged evidence and open /client/<id> and /feature/<id>
  Scenario: The client and feature pages
    Given an unknown cell with staged evidence
    When the site is built
    Then the client's page and the feature's page show the marker and the same evidence

  # Manual: build the site before and after the change, and compare the pages
  Scenario: A client without a staging file
    Given a client that the probe has not seen
    When the site is built
    Then the client's page is the same as before, apart from the legend in the footer

  # Tests: "explains the marker in one sentence" and "has the marker in the legend above the table"
  Scenario: The legend
    When a page renders
    Then its legend shows the marker and explains it in one sentence

  # Tests: "names the file that is not valid", "rejects a file for a client that has no record", "rejects a file whose name is not its client id" and "rejects a report link that is not pinned to a commit: %s"
  Scenario Outline: A staging file that is wrong
    Given a staging file with <problem>
    When the site is built
    Then the build fails and names the file

    Examples:
      | problem                                    |
      | contents that do not match the schema      |
      | a client that is not in data/clients       |
      | a name that is not its client's id         |
      | a report link that is not pinned to a commit |

  # Test: "returns nothing when no report has been ingested yet"
  Scenario: Before the first report
    Given there is no data/observations directory
    When the site is built
    Then the build succeeds, and no cell has a marker
