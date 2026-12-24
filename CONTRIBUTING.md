# Contributing to canimcp-probe

Thank you for helping improve the probe. Every change starts from an issue with testable acceptance
criteria; [`PR.md`](PR.md) describes how an issue becomes a pull request.

## Set up and check

Install [Vite+](https://viteplus.dev/guide/) so the `vp` command is available, then run these from
the repository root:

```bash
vp install
vp run quality
```

`vp install` uses the pnpm version pinned in `package.json` and generates the Worker types in
`worker-configuration.d.ts`. `vp run quality` runs `vp check` (format, lint, and type check),
`vp test`, Stylelint, HTML Validate, Knip, and the Varlock schema check. CI runs the same command.

The landing page and the privacy notice have their own browser tests, which also run axe. CI runs
them after `vp run quality`. Install the browser once, then run them:

```bash
pnpm exec playwright install chromium
vp run test:pages
```

## Run the probe locally

The probe signs the `Mcp-Session-Id` values it mints with the `SESSION_ID_KEY` secret. Locally,
wrangler reads it from `.dev.vars`, which git ignores. Create the file once:

```bash
printf 'SESSION_ID_KEY=%s\n' "$(openssl rand -hex 32)" > .dev.vars
```

The key must be at least 32 characters. Without it the probe still serves every request, but it
mints no session ids, so a legacy client's `tools/call` cannot be joined to its `initialize`.

Rows go to a local D1 database, which wrangler keeps in `.wrangler/` (git ignores it). Create its
table once, and again whenever a new file appears in `migrations/`:

```bash
pnpm exec wrangler d1 migrations apply DB --local
```

Then start the probe:

```bash
pnpm exec wrangler dev --local
```

This serves the probe at `http://localhost:8787/mcp`. Add it to an MCP client as a Streamable HTTP
server and ask the client to call `describe_observation`. To read what it stored, run
`pnpm exec wrangler d1 execute DB --local --command "SELECT * FROM observations"`.

The retention purge runs daily on the cron in `wrangler.jsonc` and deletes rows older than
`RETENTION_DAYS`. To run it now against the local database, while `wrangler dev` is running:

```bash
curl http://localhost:8787/cdn-cgi/local/scheduled
```

## Where things live

- `src/` holds the Worker. `src/probe.ts` is the HTTP edge, `src/d1-store.ts` writes the rows,
  `src/limits.ts` holds the rate limiter and the daily caps, `src/forget.ts` answers `/forget`,
  and `src/privacy-lists.json` is the recorded and never-recorded lists from the pilot spec,
  which a test keeps in step with `docs/pilot-spec.md`.
- `public/` holds the landing page and the privacy notice, served as static assets. When
  `src/privacy-lists.json` changes, change the lists on both pages too: `test/pages/` fails until
  they match. The pages state the address in `wrangler.jsonc`, and `test/deployment.test.ts` keeps
  the two in step.
- `src/report/schema.ts` defines the observation report once, in Zod. Its JSON Schema is generated
  into `schema/` and `public/schema/`: run `vp run schema:write` after a change, and never edit the
  JSON. A published version never changes in a way that makes an older report invalid or gives a
  field another meaning; that needs version 2.
- `src/aggregate/` turns stored rows into a report. It is not part of the Worker. Its
  `known-names.ts` holds the client names and extension ids a report may publish from one reporter.
- `scripts/export-report.ts` reads the deployed probe's rows and writes `reports/`. Its log is public,
  so print only counts and the message of a `PublicError`. `test/fixtures/golden-report.json` is the
  report for `test/fixtures/observations-dump.json`, byte for byte: when a change to the report is
  intended, check the new golden file by hand.
- `migrations/` holds the D1 schema. Each file runs once, in name order, through
  `wrangler d1 migrations apply`.
- `docs/runbook.md` says how the probe is deployed, and how to read its live logs.
- `docs/adr/` holds the decision records. Copy `0000-template.md` for a new one.
- `scenarios/` holds each issue's acceptance criteria as Cucumber scenarios.
- `spikes/` holds frozen spike code, kept as evidence for the decision records. The root checks
  leave it alone, and so should changes outside the spike's own issue.
- `tools/spec-checks/` is a separate npm package that checks the pilot spec. The root `vp install`
  does not install its dependencies, so run `npm ci` and then `npm test` in that folder; its
  [README](tools/spec-checks/README.md) lists the other commands.

## Licences

Code is licensed under the MIT licence ([`LICENSE`](LICENSE)). Observation reports in `reports/`
are licensed under CC BY 4.0 ([`reports/LICENSE.md`](reports/LICENSE.md)).
