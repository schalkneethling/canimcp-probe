# Issue #16: https://github.com/schalkneethling/canimcp-probe/issues/16
#
# The code and tests are in blues/canimcp. There is no Cucumber runner. Each
# scenario names the test in canimcp's tests/promote-observations.test.ts that
# checks it.

Feature: canimcp promotes what two reporters agree on
  An observation reaches a client's record only when two people sent it, or
  when a maintainer approves it. It never replaces what a person wrote.

  # Test: "promotes what two reporters sent in one shape"
  Scenario: Two reporters agree
    Given one shape that two reporters sent
    When the report is ingested
    Then the client's record gains "yes" cells with provenance "observed"
    And each links to the report, pinned to a commit
    And its notes give the counts and say if it was a declared capability, a called method or the format of the requests

  # Test: "uses a called method's own reporters, not the shape's"
  Scenario: Only one of them called the tool
    Given one shape that two reporters sent
    And only one of them called tools/call
    When the report is ingested
    Then what the shape declares is promoted
    But tools.call is not, and a line asks for a maintainer's review

  # Tests: "does not add up reporters across shapes" and "says when every observation of the client came from one reporter"
  Scenario: The evidence is spread over two versions
    Given two versions of a client, each sent by one reporter
    When the report is ingested
    Then the record does not change
    And a line asks for a maintainer's review
    And the line says if both came from the same reporter

  # Test: "promotes only the cell it names, and the notes say so"
  Scenario: A maintainer approves one cell
    Given an observation from one reporter
    When the report is ingested with an approval for that client and feature
    Then that cell is promoted, and its notes say that a maintainer approved it
    And no other cell is

  # Test: "writes nothing at all when an approval names something that was not observed"
  Scenario: An approval for something the report does not have
    When the report is ingested with an approval that matches no observation
    Then the command fails, and no file changes

  # Test: "does not replace an observed cell with older evidence"
  Scenario: Ingesting an old report again
    Given an observed cell from a newer report
    When an older report is ingested
    Then the cell does not change

  # Test: "never writes over a %s cell, and flags one that disagrees"
  Scenario Outline: Someone already set the cell
    Given a <provenance> cell that says no
    When two reporters sent the feature, or a maintainer approved it
    Then the cell does not change
    And a "[review needed]" line names the client, the feature, the provenance and the counts

    Examples:
      | provenance  |
      | manual      |
      | submission  |
      | conformance |

  # Test: "promotes eight cells for one client without holding any back"
  Scenario: Many cells at once
    Given one shape from two reporters that leads to eight features
    When the report is ingested
    Then all eight are promoted

  # Tests: "moves forward when two reporters declared the newer revision", "needs a maintainer when one reporter declared it" and "never moves back, and flags the older revision"
  Scenario: The protocol version
    Given a record at 2025-11-25
    Then two reporters on 2026-07-28 move it forward
    But one reporter on 2026-07-28 needs a maintainer's approval
    And 2025-06-18 is flagged and never written

  # Test: "does not trust a revision newer than the one canimcp tracks, whatever its count"
  Scenario: A made-up protocol version
    Given many reporters on 2099-01-01
    When the report is ingested
    Then the record does not change, and a line asks for a maintainer's approval

  # Test: "approves the revision it names, not a newer one that someone made up"
  Scenario: Approving one of two protocol versions
    Given one reporter on 2026-07-28 and one on 2099-01-01
    When a maintainer approves 2026-07-28
    Then the record moves to 2026-07-28, and 2099-01-01 still asks for an approval

  # Test: "ignores a connection that was mcp-remote's"
  Scenario: The protocol version behind mcp-remote
    Given a client that connected through mcp-remote
    When the report is ingested
    Then the client's protocol version does not change

  # Tests: "changes only what was promoted, and keeps comments and line breaks" and "leaves every client file as it is when there is nothing to change"
  Scenario: Editing a client file
    Given a client file with comments
    When a cell is promoted
    Then only that cell is new, and the comments are still there
