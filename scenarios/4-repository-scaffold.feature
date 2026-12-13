# Acceptance criteria for issue #4, "Repository scaffold with `vp create` and
# Calavera".
#
# There is no Cucumber runner. Each scenario names the command that checks it,
# or says how to check it by hand.

Feature: Repository scaffold for canimcp-probe
  Vite+ owns formatting, linting, type checking and tests, Calavera adds the
  rest of the recipe, and CI runs the same checks as a contributor does.

  # Command: in a fresh clone, `vp install`, `vp check`, `vp test`.
  # `vp run quality` runs both checks plus the recipe's linters.
  Scenario: A fresh clone passes every check
    Given a fresh clone of the repository
    When `vp install`, `vp check` and `vp test` run
    Then all three pass
    And `vp test` runs exactly one placeholder test

  # Check: the "CI" workflow's run on the pull request. Locally,
  # `zizmor .github/` runs only the offline audits; with a token in GH_TOKEN
  # it also runs the online ones, as CI does.
  Scenario: CI runs the same checks and audits its own workflows
    Given a pull request
    When CI runs
    Then the Quality job runs `vp check` and `vp test` through `vp run quality`
    And the zizmor job reports no findings on the workflows

  # Manual check: read the opening paragraph of README.md.
  Scenario: The README states the purpose
    Given README.md
    When it is read
    Then its opening paragraph states the purpose in two sentences
    And it links blues/canimcp#32

  # Command: `grep '^## ' docs/adr/0000-template.md`.
  Scenario: The ADR template has the nine sections
    Given the docs/adr directory
    When it is listed
    Then 0000-template.md exists
    And it has the sections Status, Date, Issue, Decides, Context, Evidence, Decision, Alternatives considered and Open questions

  # Manual check: the pull request description.
  Scenario: The pull request documents every command
    Given the pull request for issue #4
    When it is read
    Then it lists every documented command, each noted as run once by the implementer
