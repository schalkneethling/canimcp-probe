# Observation reports

Each `<date>.json` is one report, named after the UTC day it was built. `latest.json` is a copy of
the newest one. The format is version 1 of the
[report schema](../schema/observation-report.v1.json).

A report appears here after a maintainer merges the pull request that
[`export-report.yml`](../.github/workflows/export-report.yml) opens every Monday.

## Method

- **Source.** The requests MCP clients sent to the public probe at
  `https://canimcp-probe.browser-compat.dev`. A client is in a report only if someone connected it,
  so the reports are not a sample of all clients and say nothing about how popular one is.
- **Window.** `observation_window` gives the first and last UTC day covered. A report covers every
  complete day the probe still stores, up to 89 days, and none from before 2026-12-23, when it went
  public. Two weekly reports mostly count the same observations. Do not add their counts together.
- **What a shape is.** One client version at one protocol revision, with the capabilities it
  declared. A report records declarations and requests. It does not show that a feature works.
- **Reporters.** `reporters` counts distinct reporter labels, which people choose themselves. Two
  labels can belong to one person, so the count is evidence, not proof, of two people.
- **What is withheld.** A client's name, title or version, or the name of a capability or of a key
  inside one, is published if at least two labels sent it. One label is enough for a name canimcp
  lists, a short and plain version, a known extension, and a key the MCP specification names. A string
  or number inside a capability is replaced by its type. The [pilot spec](../docs/pilot-spec.md) gives
  the full rules in sections 5 and 6.
- **Personal data.** Every report carries the data statement
  `personal_data_stored: 'pseudonymous reporter labels only'`. It describes the probe's database. The
  labels themselves are never in a report.

A published report cannot be retracted. Deleting observations from the probe changes later reports,
not these.

## Licence

The reports are licensed under CC BY 4.0 (SPDX identifier `CC-BY-4.0`). [`LICENSE.md`](LICENSE.md)
says how to give credit.
