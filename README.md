# canimcp-probe

canimcp-probe is a passive, public Model Context Protocol (MCP) endpoint that records what a
released MCP client declares when a person connects it: the protocol revision, `clientInfo`,
capabilities, and a few transport facts, with nothing that identifies the person. It publishes
those observations as aggregated reports that [canimcp](https://github.com/blues/canimcp) ingests
as evidence, as proposed in [blues/canimcp#32](https://github.com/blues/canimcp/issues/32).

## Status

The probe serves both protocol eras, stores its rows in D1, limits how much it stores and lets
developers delete their own rows. The landing page and the privacy notice are in `public/`. A push
to `main` deploys it to `canimcp-probe.browser-compat.dev`, once the setup in the runbook is done.

- [`docs/add-the-probe.md`](docs/add-the-probe.md): connecting your MCP client, and deleting what it sent.
- [`docs/pilot-spec.md`](docs/pilot-spec.md): the pilot spec for blues/canimcp#32.
- [`docs/runbook.md`](docs/runbook.md): deploying the probe, exporting reports, deleting rows and handling incidents.
- [`docs/adr/`](docs/adr/): decision records, starting with the SDK strategy (ADR-0001).
- [`docs/findings/`](docs/findings/): the field test with released MCP clients.

## Development

```bash
vp install
vp run quality
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for what these run and how the repository is laid out.

## Licence

Code: MIT ([`LICENSE`](LICENSE)). Observation reports in `reports/`: CC BY 4.0
([`reports/LICENSE.md`](reports/LICENSE.md)).
