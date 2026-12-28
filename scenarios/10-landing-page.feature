# Acceptance criteria for issue #10, "Landing page and privacy notice".
#
# There is no Cucumber runner. Each scenario names the test that checks it, in
# test/pages/pages.spec.ts, which runs in a browser against `wrangler dev`.
#
# The issue says "token" where the project says "reporter label". The 30-day
# D1 Time Travel window is the Workers Paid figure; on Workers Free it is 7.

Feature: A developer can add the probe, and see what it keeps, from its pages alone

  # Test: "the landing page works without JavaScript"
  Scenario: Reading the landing page with JavaScript off
    Given the landing page with JavaScript disabled
    When it is read
    Then the endpoint URL, the allowed label characters, the command that makes a label and the privacy link are visible
    And the label button is not shown
    And the page has one h1 and header, main and footer landmarks

  # Test: "the command on the page makes a label the probe accepts"
  Scenario: Making a label by hand
    Given the command the landing page shows
    When it is run in a POSIX shell
    Then it prints a label the endpoint accepts

  # Test: "the button makes a reporter label from the keyboard"
  Scenario: Making a label with the button
    Given JavaScript is enabled and nothing has been announced
    When the label button is activated by keyboard
    Then a label matching ^[A-Za-z0-9_-]{16}$ is announced in a polite live region
    And the label, the request header and the endpoint URL that hold it are in selectable text fields

  # Tests: "has no accessibility violations", "does not scroll sideways on a narrow screen"
  Scenario: Accessibility in both colour schemes
    Given the landing page and the privacy notice
    When axe runs in light and dark colour schemes
    Then there are no violations and text contrast is at least 4.5:1

  # Test: "says who runs the probe"
  Scenario: Who runs the probe
    Given the landing page and the privacy notice
    When they are read
    Then each says the probe is community-run, operated by Schalk Neethling, and not run by Blues

  # Test: "lists exactly what the code records and never records"
  Scenario: The lists match the code
    Given the shared recorded and never-recorded lists
    When the pages are rendered
    Then both lists on each page equal the lists the code uses, item for item

  # Test: "says whose records the never-recorded list covers" and "counts the
  # backups in how long an observation is kept". Both points come from Brandon's
  # review in blues/canimcp#32.
  Scenario: The never-recorded list does not hide what Cloudflare keeps
    Given either page
    When someone reads only the lists and the summary
    Then the list is headed "Never recorded by the probe"
    And the line below it names Cloudflare's records and links to that section of the notice
    And the summary says backups can bring an observation back for 30 more days

  # Test: "the privacy notice states retention, backups and publication truthfully"
  Scenario: What the privacy notice must and must not say
    Given the privacy notice
    When it is searched
    Then it names the 90-day limit and the 30-day D1 Time Travel window
    And it says published reports cannot be retracted
    And it calls the reporter label a persistent pseudonymous identifier
    And it never claims that no personal data is stored

  # Test: "shows the deletion commands the endpoint accepts"
  Scenario: Deleting from the notice's instructions
    Given the privacy notice
    When its deletion commands are read
    Then they match the command the tool gives

  # Tests: "the pages carry their security headers", "the Worker still answers every other path"
  Scenario: Pages and endpoint side by side
    Given the pages are static assets in front of the Worker
    When /mcp, /forget and an unknown path are requested
    Then the Worker answers them as before
