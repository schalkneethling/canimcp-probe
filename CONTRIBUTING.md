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

## Run the probe locally

The probe signs the `Mcp-Session-Id` values it mints with the `SESSION_ID_KEY` secret. Locally,
wrangler reads it from `.dev.vars`, which git ignores. Create the file once:

```bash
printf 'SESSION_ID_KEY=%s\n' "$(openssl rand -hex 32)" > .dev.vars
```

The key must be at least 32 characters. Without it the probe still serves every request, but it
mints no session ids, so a legacy client's `tools/call` cannot be joined to its `initialize`.

```bash
pnpm exec wrangler dev --local
```

This serves the probe at `http://localhost:8787/mcp`, with rows kept in memory until the process
stops. Add it to an MCP client as a Streamable HTTP server and ask the client to call
`describe_observation`.

## Where things live

- `src/` holds the Worker. `src/probe.ts` is the HTTP edge, and `src/privacy-lists.json` is the
  recorded and never-recorded lists from the pilot spec, which a test keeps in step with
  `docs/pilot-spec.md`.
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
