# Acceptance criteria for issue #2, "Spike: field test with released MCP
# clients".
#
# There is no Cucumber runner. The owner runs the clients by hand, so almost
# every scenario is manual. Each one says how to check it. The tooling that
# supports the run is automated: field-log mode (test/field-log.test.ts) and
# the summary script (test/field-summary.test.ts).
#
# The commands for a run are in docs/findings/field-test-runbook.md. The
# results go in docs/findings/field-test-2026-12.md (the issue names 2026-10,
# but the runs happen in December 2026).

Feature: Field test with released MCP clients
  The owner points real released clients at the scratch Worker from issue #1,
  running locally with field-log mode on, and records what each client sends.

  Background:
    Given the scratch Worker runs with "wrangler dev --local --var FIELD_LOG:1"
    And its output is saved to a log file under spikes/issue-1/.tmp/
    And nothing is deployed and nothing is stored beyond that local log

  # Test: test/field-log.test.ts > "holds the allow-listed fields and nothing from the body or other headers"
  # and "never holds an Authorization header, a Cookie header or a tool-call argument".
  Scenario: Field-log line content
    When a client sends a request to /mcp and the probe reads the reply to the end
    Then one JSON line is written with a timestamp, the HTTP method, the path, the capture headers, the declared fields, the classification and the reply
    And the line holds no request body, no tool-call argument, no Authorization header and no Cookie header

  # Test: test/field-log.test.ts > "writes nothing when FIELD_LOG is not set"
  # and "does not log requests to other paths". Manual check: grep wrangler.jsonc for FIELD_LOG (no match).
  Scenario: Field-log mode is off unless asked for
    Given the Worker runs without the FIELD_LOG variable
    When a client sends a request to /mcp
    Then no field-log line is written

  # Test: test/field-log.test.ts > "logs a GET request ..." (also DELETE and OPTIONS)
  # and "keeps the OPTIONS answer at 405 with no CORS headers".
  Scenario Outline: Every HTTP method is logged
    When a client sends a <method> request to /mcp
    Then a field-log line records the method, the Origin header and the reply status
    And an OPTIONS request is still answered 405 with no CORS headers

    Examples:
      | method  |
      | GET     |
      | DELETE  |
      | OPTIONS |

  # Test: test/field-summary.test.ts > "factsOf" and "renderMarkdown".
  # Manual check: run `node scripts/field-summary.ts <log-file>` on the real
  # log and confirm that no table cell is blank.
  Scenario: Summary script output
    Given a log file with a legacy client, a modern client, a falling-back client and a browser client
    When scripts/field-summary.ts reads it
    Then each client has one row with every per-client fact
    And every absent value is the word "absent"
    And each client's requests are listed in order with timestamps to the second

  # Manual (owner run). Check: open docs/findings/field-test-2026-12.md and
  # confirm every one of the three rows has no cell that is blank or "TODO".
  # Run the commands in the runbook once per client and paste the output of
  # field-summary.ts.
  Scenario: Each chosen client has a row with every per-client fact
    Given a command-line client, a desktop client and a browser-based client chosen by the owner
    When each connects to the scratch Worker and the developer calls the spike_echo tool
    Then the findings table has a row for it
    And the row holds: protocol revision sent, how it is conveyed, clientInfo as sent or absent, capabilities verbatim, whether server/discover came first, whether a GET stream was opened, whether the minted session id was echoed, whether notifications/initialized and DELETE were sent, and the Accept preference
    And absent values are written as "absent" and not left blank

  # Manual (owner run). Check: the "Version 2026-07-28 and server/discover"
  # section of the findings names each client that sent 2026-07-28 (the
  # "Sent 2026-07-28" column of the summary), or says in one sentence that none did.
  Scenario: Client that supports 2026-07-28
    Given a client that supports protocol version 2026-07-28
    When it connects
    Then the findings say whether server/discover was called first
    And if no tested client supports it, the findings say so in one sentence
    And the pilot spec's note that modern traffic is untested in the wild is recorded in that case

  # Manual (owner run). Check: the findings section "Request order and
  # timestamps" has one table per falling-back client, copied from the
  # per-sequence tables of field-summary.ts, with "Time (UTC)" to the second.
  # Compare the gaps against the 60-second correlation window.
  Scenario: Client that falls back or sends an unsupported revision
    Given a client that falls back or sends an unsupported revision
    When its sequence is recorded
    Then the findings show the order of requests with timestamps accurate to the second
    And the 60-second correlation window can be checked from them

  # Manual (owner run). Check: the "Origin and OPTIONS" section lists the
  # Origin value from the "Origin" column and the "OPTIONS preflight first"
  # column. If the browser client sent no Origin, the section says "absent".
  Scenario: Browser-based client
    Given a browser-based client
    When it connects
    Then the findings list the Origin value sent
    And the findings say whether an OPTIONS preflight request came first

  # Manual (owner run). Check: the "Proxy identity" section states the name
  # from the clientInfo column for the mcp-remote run, and says whether it is
  # mcp-remote's name or the end client's.
  Scenario: Proxy client such as mcp-remote
    Given a proxy client forwarding for another client
    When it connects
    Then the findings state which clientInfo name the probe saw, the proxy's or the end client's

  # Manual (owner run). Check: the "clientInfo names" section lists every name
  # from the "clientInfo names seen" output of field-summary.ts that does not
  # match a canimcp client, and a separate list of names the owner agrees may
  # appear in the sample report.
  Scenario: Names for the alias table and the sample report
    When all runs are summarised
    Then the findings list each observed clientInfo name that does not match a canimcp client
    And the findings list each client name the owner agrees may appear in the sample report

  # Manual (owner run). Check: the "Dual-era blind spot" section names every
  # client whose "Era(s) the probe saw" column is "modern" only, because such
  # a client never reveals a legacy declaration to the probe.
  Scenario: Dual-era blind spot
    Given clients that support both eras
    When they connect to the probe
    Then the findings state which clients are dual-era and therefore never reveal a legacy declaration to the probe

  # Manual (owner run). Check: the same client is run at two versions with one
  # log file each, and the findings hold one row per version.
  Scenario: Same client at two versions
    Given the same client at two versions
    When both connect
    Then each version has its own row, because each version is its own shape

  # Manual (owner run). Check: the PR description has a list of every command
  # and every manual client step, each marked "run once".
  Scenario: PR lists commands and manual steps
    When the PR is opened
    Then it lists every command run and every manual client step, each noted as run once
