# Acceptance criteria for issue #11, "Deployment, secrets and logging hygiene".
#
# There is no Cucumber runner. Each scenario names the test that checks it, or
# the section of docs/runbook.md that records a check on a deployed Worker.

Feature: The probe is deployed from CI and its logs hold nothing a client sent

  # Tests: test/deployment.test.ts, "applies migrations before it deploys",
  # "uses the two Cloudflare secrets and no other". Runbook: "How a deployment runs".
  Scenario: Deploying from main
    Given a push to main
    When deploy.yml runs
    Then the migrations are applied before the Worker is deployed
    And the workflow uses only the Cloudflare API token and the account id

  # Test: test/deployment.test.ts, "stores no logs"
  # Runbook: "What the logs contain"
  Scenario: Nothing from a request reaches the logs
    Given a deployed Worker with stored logs off
    When a request carries a marker in a header, in its body and as its reporter label
    Then no log entry is stored
    And no line the Worker writes to the live log contains the marker

  # Test: test/server.test.ts, "logs an SDK error as its class and code, never its message"
  Scenario: An SDK error with client text in its message
    Given an SDK error whose message holds a string from the body
    When it is logged
    Then the line holds the error class and code only

  # Runbook: "The daily cap alert"
  Scenario: The daily cap alert is visible
    Given a deployed Worker whose global daily cap is reached
    When one more request arrives
    Then the fixed alert line is visible where the runbook says to look

  # Tests: test/deployment.test.ts, "serves one public address" and "... gives that address"
  Scenario: One public address
    Given the deployed configuration
    Then the Worker answers on its custom domain only
    And both pages state that address
