# Issue #62: https://github.com/schalkneethling/canimcp-probe/issues/62
#
# There is no Cucumber runner. The Action has its own tests, so these are checked by hand, on the
# first runs after the workflow is on main.

Feature: The maintainer can have a Dependabot pull request reviewed
  A review can cost money, so it starts only when the maintainer asks for it.

  Scenario: A review by hand
    Given an open Dependabot pull request whose checks have finished
    When the maintainer starts the workflow on main with its number
    Then the pull request gets one comment with the review

  Scenario: Nothing starts on its own
    Given the workflow is on main
    When a pull request is opened, updated, or commented on
    Then no review starts

  Scenario: Another branch
    Given a branch other than main that has the workflow
    When the workflow is started from that branch
    Then the review job is skipped

  Scenario: A pull request that Dependabot did not open
    Given a pull request that a person opened
    When the workflow is started with its number
    Then no comment is posted
    And no model is asked

  Scenario: The same commit again
    Given a pull request with a review comment for its latest commit
    And the checks have not changed since
    When the workflow is started again
    Then no second review runs
