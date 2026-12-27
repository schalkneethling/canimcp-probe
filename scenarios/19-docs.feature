# Issue #19: https://github.com/schalkneethling/canimcp-probe/issues/19
#
# There is no Cucumber runner. Each scenario names the test that checks it, in
# test/documentation.test.ts, or says that it is checked by hand.

Feature: Adding the probe to a client, and running it
  A developer who has never seen the project can connect a client from
  docs/add-the-probe.md. A maintainer can delete rows and handle an incident
  from docs/runbook.md.

  # Checked by hand: each client's section gives the date, the version and what
  # was run. Test: "says when each client was checked, and with which version"
  Scenario Outline: A documented client reaches the tool
    Given a new configuration for <client>
    When its snippet is followed
    Then describe_observation returns what the probe saw
    And the section records the date and the version

    Examples:
      | client        |
      | Claude Code   |
      | Cursor        |
      | MCP Inspector |
      | mcp-remote    |

  # Test: "gives JSON a client can read, with the real endpoint and the label in a header"
  Scenario: The snippets can be pasted
    Given every JSON block in the guide
    When it is parsed
    Then it names the public endpoint and sends the label in Reporter-Label

  # Test: "gives the deletion commands the tool and the privacy notice give"
  Scenario: A developer deletes what they sent
    Given the guide
    When a developer looks for how to delete their data
    Then the commands match the ones the tool and the privacy notice give

  # Tests: "deletes one row by observation id", "deletes a session",
  # "deletes a label's rows and its counts, by the id of one of them" and
  # "deletes a label's rows and its counts". Also run by hand on the deployed probe.
  Scenario: A maintainer deletes a known row
    Given a stored row with a known observation id, session or label
    When the runbook's command is run
    Then that row is gone and other rows are not

  # Test: "finds the rows that hold a value"
  Scenario: A maintainer finds the rows that hold something they should not
    Given a value in a client name, a capability key or a label
    When the runbook's search is run
    Then it lists those rows without printing the value

  # Test: "purges only rows past the retention period"
  Scenario: A maintainer purges by hand
    Given a row older than 90 days and a newer one
    When the runbook's purge is run
    Then only the older row is gone

  # Tests: "stops storing for the day, and starts again" and
  # "keeps what was already counted against the daily cap, even for deleted rows"
  Scenario: A maintainer stops the probe storing rows
    Given the runbook's command to stop storing
    When a request arrives
    Then it is answered and not stored
    And the command to start again undoes this

  # Test: "names the time a deleted row can still be recovered"
  Scenario: The incident path says what deletion does not reach
    Given the incident section
    When a maintainer reads it
    Then it says Time Travel can recover a deleted row for 30 days

  # Test: "never puts a value a client chose into a command"
  Scenario: A hostile value is searched for safely
    Given a stored client name that holds $(a command)
    When a maintainer follows the runbook to search for it
    Then the shell does not run it

  # Test: "never shows a placeholder the probe would accept as a label"
  Scenario: A snippet is pasted without changing it
    Given a snippet with its placeholder label
    When a client sends it
    Then the probe treats it as no label, so nobody shares one
