# Runbook

How the probe is deployed, how to see what it is doing, how to export a report and delete rows, and
what to do [if a stored row holds something it should not](#if-a-stored-row-holds-something-it-should-not). The probe runs as one Cloudflare
Worker with one D1 database at `https://canimcp-probe.browser-compat.dev`.

Run every command from the repository root after `vp install`. Wrangler uses your own sign-in
(`pnpm exec wrangler login`). [Which commands were run](#which-commands-were-run) says what was
tested and when.

## First deployment

Do this once, before the first `deploy.yml` run. Until it is done, that workflow fails without
deploying anything.

1. Create the database. Answer no when wrangler offers to add it to the configuration: wrangler finds
   it by name. Its location cannot be changed later.

   ```bash
   pnpm exec wrangler d1 create canimcp-probe
   ```

2. Create its tables:

   ```bash
   pnpm exec wrangler d1 migrations apply DB --remote
   ```

3. Check that no other Worker on the account uses the rate limiter `namespace_id` in
   `wrangler.jsonc`, or the two share their counts.

4. Before the probe is public, turn off Browser Integrity Check for the probe. It refuses requests
   with some user agents, such as the default of Python's urllib, before the probe sees them. In the
   Cloudflare dashboard, open the `browser-compat.dev` zone, then **Rules**, and create a
   configuration rule: hostname equals `canimcp-probe.browser-compat.dev`, Browser Integrity Check
   off.

   Then check that **Bot Fight Mode** is off for the zone. It can challenge MCP clients, it sets a
   cookie although the privacy notice says there are none, and no rule can exempt one hostname.

5. Deploy with a new `SESSION_ID_KEY`. The first deployment must carry the secret, because
   Cloudflare cannot store a secret for a Worker that does not exist yet. This also creates the DNS
   record and the certificate, and the probe is public from here on. The output must list
   `schedule: 17 3 * * *`, the daily purge.

   ```bash
   SECRETS="$(mktemp)"
   printf 'SESSION_ID_KEY=%s\n' "$(openssl rand -hex 32)" > "$SECRETS"
   pnpm exec wrangler deploy --secrets-file "$SECRETS"
   rm "$SECRETS"
   ```

6. Check the result:

   ```bash
   # 200. A 403 with "error code: 1010" means step 4 has not taken effect.
   curl -s -o /dev/null -w '%{http_code}\n' -A 'Python-urllib/3.12' https://canimcp-probe.browser-compat.dev/privacy
   # No output: Cloudflare adds nothing to the page. It adds its Web Analytics script only for
   # browsers, so this sends a browser's user agent.
   curl -s -A 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' -H 'Accept: text/html' https://canimcp-probe.browser-compat.dev/privacy | diff - public/privacy.html
   # No output: no cookies.
   curl -sI https://canimcp-probe.browser-compat.dev/privacy | grep -i set-cookie
   ```

7. Create an API token in the dashboard with the account permissions **Workers Scripts: Edit** and
   **D1: Edit**, limited to this one account. Give it to GitHub together with the account id. Each
   command prompts for the value, so it does not end up in your shell history:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

   Cloudflare's API reference lists Workers Scripts as enough to attach a custom domain. If
   `wrangler deploy` reports an authentication error for the domain, add the zone permission
   **Workers Routes: Edit** for `browser-compat.dev`.

## How a deployment runs

Every push to `main` runs `.github/workflows/deploy.yml`:

1. It applies new D1 migrations. If one fails, the workflow stops and the old Worker keeps running.
2. It deploys the Worker. If `SESSION_ID_KEY` is missing, this fails and the old Worker keeps running.
   Wrangler attaches the domain and the purge schedule after the upload, so if one of those fails,
   the workflow is red but the **new Worker is already live**. Read the log to see which case it is.

If the log of a red run does not list `schedule: 17 3 * * *`, the probe may be storing rows that
nothing deletes. Apply the domain and the schedule again, without a new version of the Worker:

```bash
pnpm exec wrangler triggers deploy
```

In CI, wrangler takes over the hostname without asking if another Worker or DNS record uses it.

The old Worker serves requests between the two steps, so a migration must also work with the code
that is already deployed. The log shows migration names and the settings in `wrangler.jsonc`, never
rows or secrets.

To see the deployments, and to go back to the previous Worker:

```bash
pnpm exec wrangler deployments list --name canimcp-probe
pnpm exec wrangler rollback --name canimcp-probe
```

A rollback does not undo a migration, and the next push to `main` deploys `main` again, so revert the
bad commit too. Wrangler warns if a secret changed since that version. Stop there if the key was
replaced because it leaked, because the rollback may bring the old key back.

**Do not roll back to a version from before the `Reporter-Label` header (issue #46).** It ignores the
header and stores those requests without their label, so a deletion by label cannot find them, and
deploying `main` again does not add the label. Revert the bad commit on `main` instead, which keeps
the header working.

To replace `SESSION_ID_KEY`, which ends every session id handed out so far:

```bash
openssl rand -hex 32 | pnpm exec wrangler secret put SESSION_ID_KEY
```

Cloudflare can refuse this right after a rollback, because the latest version is then not the
deployed one. Deploy again first.

## The weekly report

`.github/workflows/export-report.yml` runs every Monday at 04:41 UTC. It writes `reports/<date>.json`
and `reports/latest.json` and opens a pull request from the `observation-report` branch. A later run
replaces a report that was not merged.

A report is public from the moment the workflow pushes it, before anyone reviews it. The rules in
`src/aggregate/publication.ts` decide what it holds (pilot spec, section 5). The workflow runs them from
`main`, so a change to them takes effect once it is merged.

Set it up once, in this order. The token comes last because it is what starts publication: without it,
every run fails before it pushes anything. With the token but not the setting, a run would push the
report and then fail to open its pull request.

1. Let workflows open pull requests. The desired state is in `.github/repository-controls.json`:

   ```bash
   node scripts/repository-controls.mjs --apply
   ```

   GitHub's setting also lets a workflow approve pull requests. That gives nothing away here, because
   the ruleset on `main` requires checks and no approvals.

2. Create a second API token in the Cloudflare dashboard with one account permission, **D1: Read**,
   limited to this one account. Do not reuse the deployment token, which can change the Worker. The
   command prompts for the value:

   ```bash
   gh secret set CLOUDFLARE_D1_READ_TOKEN
   ```

The report is built from `main`, but the deployed Worker serves its schema. Before the first run, and
after a rollback, check that they are the same; no output means they are:

```bash
curl -s https://canimcp-probe.browser-compat.dev/schema/observation-report/v1.json | diff - schema/observation-report.v1.json
```

Start a run by hand, from `main` only:

```bash
gh workflow run export-report.yml
```

On the pull request, select **Approve workflows to run**, because GitHub does not start checks on its
own for a pull request a workflow opened. Then read the diff of `reports/latest.json` and merge it.

To build a report yourself, with your own wrangler sign-in, without touching `reports/`:

```bash
node scripts/export-report.ts --out /tmp/canimcp-probe-report
```

When a run fails, its log shows only an error code, on purpose. Run the same command yourself, and if
wrangler is what failed, run a query directly to see its message:

```bash
pnpm exec wrangler d1 execute DB --remote --command "SELECT COUNT(*) AS rows_stored FROM observations"
```

GitHub turns a schedule off after 60 days without activity in the repository. The **Actions** tab then
offers to turn it back on.

## Review a Dependabot pull request

`.github/workflows/dependency-triage.yml` runs [dependency-triage](https://github.com/schalkneethling/dependency-triage)
on one Dependabot pull request and posts a comment on it. It starts only when somebody asks for it,
because a review can use SubQ and Claude, which cost money: with the default limits at most about $1.31.

Set it up once, as the [guide of the Action](https://github.com/schalkneethling/dependency-triage#setup)
describes. It needs the secret `SUBQ_API_KEY` and the variables `ANTHROPIC_FEDERATION_RULE_ID`,
`ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID` and `ANTHROPIC_WORKSPACE_ID`. The variables
hold no secret: Anthropic accepts only a token that GitHub signs for this workflow file on `main`.

The same Anthropic rule serves several repositories. Its condition lists the ID of each one. The Console
did not save the rule without the claim `event_name`, so the rule has it with the value
`workflow_dispatch`. A comment therefore starts that event instead of the review itself. Change the rule
before you let another event start the review, or Anthropic refuses the token.

To review a pull request, write this comment on it, at the start of the comment:

```text
/dependency-triage review
```

A reaction with two eyes shows that the run was started. You can also start it with the number of the
pull request:

```bash
gh workflow run dependency-triage.yml --ref main -f pull-request=51
```

A second run does nothing while the comment is there and neither the commit nor the results of the checks
have changed since that review. To repeat a review in that case, delete the comment first.

Everyone with write access to this repository can start a review, and can read `SUBQ_API_KEY` with a
workflow on a branch. On 2026-12-28 only the owner had that access. Before you give it to someone else,
move the key to an environment that only `main` can use. The subject in the Anthropic rule already covers
that, because it ends in a `*` after the name of the owner.

## Delete rows

A developer deletes their own rows with `/forget`, which needs only the id or the label
([the guide](add-the-probe.md#delete-what-you-sent) gives the commands). Use these commands when they
ask you to do it, or in an incident.

`changes` in the output of a `DELETE` is the number of rows deleted. Set this first, or wrangler writes
the rows and values it handles to a log file on your machine:

```bash
export WRANGLER_WRITE_LOGS=false
```

### By observation id

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "DELETE FROM observations WHERE observation_id = 'OBSERVATION_ID'"
```

This deletes one request. A client that connects sends several, so also delete by session or by label if
the row has one.

### By reporter label

This also deletes the label's daily counts, as `/forget` does:

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "DELETE FROM observations WHERE reporter_label = 'REPORTER_LABEL'; DELETE FROM daily_counts WHERE scope = 'label:REPORTER_LABEL'"
```

### By the label of a row

This deletes everything sent with the same label as one row, and the label's daily counts, without
showing you the label. It deletes nothing if the row has no label:

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "DELETE FROM daily_counts WHERE scope = 'label:' || (SELECT reporter_label FROM observations WHERE observation_id = 'OBSERVATION_ID'); DELETE FROM observations WHERE reporter_label = (SELECT reporter_label FROM observations WHERE observation_id = 'OBSERVATION_ID')"
```

### By session

Only a legacy client has a session. Its first request holds what it declared, and the others share its
`encounter_id`:

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "DELETE FROM observations WHERE encounter_id = 'ENCOUNTER_ID'"
```

## Purge by hand

The Worker deletes rows older than 90 days every day at 03:17 UTC. If
[it has stopped](#is-the-daily-purge-running), do it by hand, then find out why:

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "DELETE FROM observations WHERE received_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days'); DELETE FROM daily_counts WHERE day < date('now')"
```

The 90 days are written in the command, so change them if `RETENTION_DAYS` in `wrangler.jsonc` is
shorter.

## If a stored row holds something it should not

For example, a person's name, a file path or a token in a client name. Work through
these sections in order: stop it from spreading, delete it, then fix the cause.

### Stop the next report

```bash
gh workflow disable export-report.yml
```

This does not stop a run that has already started or is waiting. List every unfinished one, and cancel
each with `gh run cancel` and its id, until the list is empty:

```bash
gh api --paginate 'repos/{owner}/{repo}/actions/workflows/export-report.yml/runs?per_page=100' --jq '.workflow_runs[] | select(.status != "completed") | {id, status}'
```

### Stop storing

Skip this if no more rows like it are arriving. It adds a million to today's count, which puts
it over the daily cap, so the probe keeps answering and stores nothing. It ends at 00:00 UTC, so run it again each
day until the fix is deployed.

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "INSERT INTO daily_counts (day, scope, count, admitted) VALUES (date('now'), 'global', 1000000, '') ON CONFLICT (day, scope) DO UPDATE SET count = count + 1000000 WHERE count < 1000000"
```

### Find the rows

A client chose the value, so **never paste it into a command**: a shell runs `$(...)` and backticks even
inside double quotes. This reads it into a variable instead, which also keeps it out of your shell
history. Run the first line, paste the shortest part of the value that is specific enough, and press
Enter:

```bash
read -r VALUE
```

```bash
HEX="$(printf %s "$VALUE" | xxd -p | tr -d '\n')"
```

Then search. The output shows where the rows are and never the value. If it lists every row, `VALUE` is
empty. The rows hold JSON, so choose a part without quotes, backslashes,
tabs, line breaks or other control characters. JSON writes those differently, so neither this search nor
the one in the published reports would find them:

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "SELECT observation_id, received_at, encounter_id, instr(COALESCE(reporter_label, ''), CAST(X'$HEX' AS TEXT)) > 0 AS in_label, reporter_label IS NOT NULL AS has_label FROM observations WHERE instr(client_info || capabilities || method || protocol_revision || COALESCE(reporter_label, ''), CAST(X'$HEX' AS TEXT)) > 0 ORDER BY received_at"
```

### Delete them

Use the commands under [Delete rows](#delete-rows): [by observation id](#by-observation-id), or
[by the label of a row](#by-the-label-of-a-row) if everything from that reporter has to go. If `in_label`
is 1, the value is in the label itself, so delete by the label.

A label can also be left in the daily counts after its rows are gone, where the search does not look. So
always run this too. At worst it resets another label's count for today:

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "DELETE FROM daily_counts WHERE scope LIKE 'label:%' AND X'$HEX' <> X'' AND instr(substr(scope, 7), CAST(X'$HEX' AS TEXT)) > 0"
```

Then run the search again. It should find nothing.

### Check whether it was published

This uses `VALUE` from the search:

```bash
git fetch origin
git log --all --oneline -S"$VALUE" -- reports
```

A commit in the output means that a report holds it, so it is public. Follow "If the report holds
something it should not" in [the report's pull request text](../.github/observation-report-pr.md). Look
at closed and open report pull requests on GitHub too, because a later run replaces the commit of an
earlier one, and this command does not see the old one. If canimcp has already ingested the report, tell
its maintainer.

If it was published and identifies a person, check whether you have to report it to a data protection
authority. Under the GDPR the limit is
[72 hours after you become aware of it](https://eur-lex.europa.eu/eli/reg/2016/679/oj#art_33).

### What deletion does not reach

D1 Time Travel can restore the database to any minute of the last **30 days**, so a deleted row can
still be recovered until 30 days after its deletion. It
[is always on](https://developers.cloudflare.com/d1/reference/time-travel/), and Cloudflare documents no
way to remove one row from it. Write down when you deleted the row.

**Never restore the database to a time before the deletion** during those 30 days. If you have no other
choice, delete the row again straight after the restore.

### Fix the cause

`src/normalise.ts` decides what is stored, and `src/aggregate/publication.ts` what is published. Add a
test with a made-up value of the same kind, fix the rule, merge it and wait for the deployment. Say in
the issue what kind of data it was, never the value. A rollback to an older Worker brings the problem
back.

### Start storing again

Only if you stopped it today. This takes the million off again, so the rows already counted today still
count. It also clears the mark of the daily cap alert, which stopping sets, unless the cap was really
reached:

```bash
pnpm exec wrangler d1 execute DB --remote --json --command "UPDATE daily_counts SET count = count - 1000000, alerted = (count - 1000000 >= 7000) WHERE day = date('now') AND scope = 'global' AND count >= 1000000"
```

### Turn the report on again

Do this in every case, once the fix is deployed. First run the search again and delete what it finds,
because rows can have arrived in the meantime:

```bash
gh workflow enable export-report.yml
```

## What the logs contain

**The probe's logs are not stored.** Workers Logs are off in `wrangler.jsonc`, and must stay off: Cloudflare adds
the request's URL to every line it stores, and that URL can hold a reporter label.

The Worker still writes short lines: error class names and codes, purge counts and the daily cap
alert. To watch them live, stop with Ctrl+C:

```bash
pnpm exec wrangler tail canimcp-probe --format json | jq -r '.logs[].message[]'
```

Keep the `jq` filter. The unfiltered output holds each request's URL and headers, including the IP
address and any reporter label. Do not save it.

Cloudflare keeps other records that this setting does not affect. **Security Analytics** and
**Security Events** for the `browser-compat.dev` zone hold sampled requests with IP address, URL and
user agent for at least 31 days. The privacy notice promises to use them only to investigate abuse or a
fault, and never to link a label or an observation to an address. A label sent in the `Reporter-Label`
header is not in the URL, but one sent in the path is. A label is also all `/forget`
needs to delete that reporter's rows, so do not give anyone else access to these records.

### The check behind this

Checked on 2026-12-23 on a scratch Worker, deleted afterwards. The requests carried a marker in the
`X-Probe-Marker` and `User-Agent` headers, the body and the reporter label.

| Setting                               | Stored in Workers Logs                                                                     | The Worker's own lines in the live log |
| ------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------- |
| Logs on, invocation logs off          | 5 lines. The one opened held the URL and path with the **marker as label**, and no headers | No marker                              |
| Logs off (the setting the probe uses) | Nothing, 1 minute after 3 requests that each logged a line                                 | No marker                              |

## The daily cap alert

When the global daily cap is reached, the Worker writes `{"alert":"global daily cap reached"}` once
that day. The live log shows it only if you are watching at that moment, so the database also keeps a
mark. `alerted` is 1 on a day the cap was reached:

```bash
pnpm exec wrangler d1 execute DB --remote --command "SELECT day, count, alerted FROM daily_counts WHERE scope = 'global'"
```

Both were seen on the scratch Worker on 2026-12-23. The count was set to the cap of 7,000 by hand, a
later request logged the alert once in the live log, and `alerted` was 1 afterwards.

The daily purge deletes earlier days, so this shows the current UTC day.

## Is the daily purge running?

With no stored logs, a failing purge shows in the data. The oldest row should be no more than
`RETENTION_DAYS` plus one day old:

```bash
pnpm exec wrangler d1 execute DB --remote --command "SELECT MIN(received_at) AS oldest FROM observations"
```

## Which commands were run

Run on 2026-12-23 with wrangler 4.172.1 against the scratch Worker and database: `d1 create`,
`d1 migrations apply`, `deploy --secrets-file` (with a JSON file), `tail`, `d1 execute` with the cap
query, and the `curl` user agent check, which returned 403 on `workers.dev`.

Run on 2026-12-23 for the first production deployment: every command under "First deployment",
`deployments list` and the oldest-row query. One test observation was stored and then deleted with
`/forget`. The owner created the configuration rule and the GitHub secrets. `deploy.yml` first ran
later that day, on the merge of the pull request that added it, and succeeded.

Run on 2026-12-24, with the owner's sign-in: `export-report.ts --out` and the row count query.

Run on 2026-12-27 for the weekly report: `repository-controls.mjs --apply` and
`gh secret set CLOUDFLARE_D1_READ_TOKEN`, both by the owner, the schema comparison, and
`gh workflow run export-report.yml`. That run succeeded, and its pull request was merged.

Run on 2026-12-27 on the deployed probe, on rows made for this check: the search, and the deletions by
observation id, by session, by reporter label and by the label of a row. Each deleted the rows it should, and the one older row
in the database was left alone. The purge by hand ran too and found nothing to delete. Stopping and
starting storage ran only on a local copy of the probe.

Run on 2026-12-29 by the owner: the comment `/dependency-triage review`, on pull request 53. The review
ran and posted its report. GitHub refused the reaction, because the job had the wrong permission. With the
corrected permission, the comment on pull request 50 got the reaction and the report on the same day.

`test/documentation.test.ts` runs the SQL of these sections against a local database, so a change to the
tables that breaks one fails the tests.

Not run yet: `rollback`, `secret put`, `triggers deploy`, `gh run cancel`, `gh workflow disable export-report.yml` and
`gh workflow enable export-report.yml`. Whoever runs one first updates this section.
