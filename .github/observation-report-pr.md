The weekly observation report, built from the deployed probe's database by `export-report.yml`.

Before you merge:

1. Select **Approve workflows to run** in the merge box. GitHub does not start checks on its own for a pull request that a workflow opened.
2. Read the diff of `reports/latest.json`. Look for a client name, title, version or capability key that identifies a person. Two reporter labels can belong to one person, so the rules can let one through.

A later run replaces this report if it is still open.

## If the report holds something it should not

It is already public. Closing this pull request and deleting its branch does not erase it, because GitHub keeps the commit reachable.

1. Run `gh workflow disable export-report.yml`, so the next run does not publish it again.
2. Close the pull request and delete the branch, then follow [Removing sensitive data from a repository](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository), which says when to contact GitHub Support.
3. Fix the publication rules in `src/aggregate/publication.ts` before you turn the workflow on again.
