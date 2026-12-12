<!--
Draft comment for blues/canimcp#32. The owner posts it; the agent does not.
Post it only after the issue #3 pull request is merged, because the links
point at the main branch. Everything between the two rules below is the
comment body.
-->

---

Hi Brandon,

The pilot spec and a sample observation report are ready for your review:

- [The pilot spec](https://github.com/schalkneethling/canimcp-probe/blob/main/docs/pilot-spec.md)
- [The sample observation report](https://github.com/schalkneethling/canimcp-probe/blob/main/docs/sample-observation-report.json), which validates against the schema sketch in the spec

The spec answers your six questions from this issue, each with a decision, and the sample was built from a field test with released clients: Claude Code, Cursor, MCP Inspector and `mcp-remote`. Two results stood out. Claude Code 2.1.333 already speaks `2026-07-28` and calls `server/discover`. And MCP Inspector 2.19.0 can speak either protocol era, which shows the probe's main blind spot: a client that can do both stays modern against the probe, so its legacy behaviour is never seen. The spec states that limit and proposes a follow-up.

I would write the five canimcp pull requests myself, from a fork, and nothing on the canimcp side starts until you agree or amend. These are the questions whose answers change the design, each with my recommended default. A yes, a no or an amendment per question is all I need:

1. **Staging.** Should observations be staged in a separate generated tree, `data/observations/<id>.yaml`, or in a new field on each cell? *Recommended: a separate generated tree*, so client records stay human-edited and staging can be regenerated or discarded without touching them.
2. **Yes only.** Should observations only ever produce `yes`? *Recommended: yes*, because a missing declaration is not evidence of no support.
3. **The mapping table.** Does each row of the mapping table (spec, section 3) hold? *Recommended: accept every row as proposed*, with `transport.sse` reported only and no rows for `logging.message`, `subscriptions.listen`, `tasks.*` or `skills.*`.
4. **Protocol version.** May an observed protocol revision update a client's top-level `protocolVersion`? *Recommended: forward only*; an observed revision older than the recorded one is flagged, not applied.
5. **Two versions.** Should two client versions count as corroboration only when they come from two distinct reporter labels? *Recommended: yes*; otherwise a maintainer reviews.
6. **Precedence.** Should `observed` never overwrite a `manual`, `submission` or `conformance` cell, replace `apify` and earlier `observed` cells, and flag every disagreement instead of writing it? *Recommended: yes*, matching how the conformance ingester treats human-owned cells.
7. **Anomaly limit.** When one report would promote more than a set number of cells for one client, should the ingester flag it and write none of them? *Recommended: yes, with a limit of 5 cells per client per report*, configurable.
8. **Delivery.** Should canimcp pull the published report, or should the probe push pull requests to canimcp? *Recommended: pull*: a scheduled canimcp workflow fetches the report, so the probe needs no write access to canimcp.
9. **Placeholder conformance cells.** Two `conformance` cells in `data/clients/cursor-vscode.yaml`, `tools.listChanged` and `sampling.createMessage`, carry exactly the values of the example in `docs/conformance-format.md`: `status: no`, `version_tested: "0.47"`, `last_verified: 2026-06-28` and the run URL `https://github.com/blues/canimcp/actions/runs/1234567890`. The nightly ingest workflow falls back to the bundled sample report when it gets no other, which would explain them. Should they be removed, re-verified, or left as they are? *Recommended: remove them back to `unknown`* unless a real run exists, because they describe the sample fixture, not Cursor.
10. **Label and badge.** Is "Observed (probe)" the right label, and which badge colour? *Recommended: "Observed (probe)" in slate* (`bg-slate-100 text-slate-800`, with dark-mode variants): a neutral colour that cannot be confused with emerald, which canimcp uses for both the `conformance` badge and `yes` cells, and the text label carries the meaning for colour-blind readers.
11. **Recorded data.** Is the recorded list (spec, section 6) acceptable within the data categories you allowed in #32? It adds the `clientInfo` title, the arrival time, a random observation id, the encounter id the probe mints, the reply facts, and an optional random reporter label to your list. *Recommended: yes*: none of them names a person, and the label is opt-in, chosen by the developer, and the only way to tell reporters apart without storing IP addresses.
12. **Where to track the work.** Should the canimcp-side work get its own issues in blues/canimcp, or stay in #32? *Recommended: stay in #32*, with each upstream pull request starting "Refs blues/canimcp#32".
13. **Hosting.** Is it fine that the endpoint runs on a domain I control rather than under canimcp.dev? *Recommended: yes*. canimcp.dev is on GitHub Pages with DNS at DNSimple, and a Cloudflare Worker on a custom domain needs that domain's zone on Cloudflare, so a canimcp.dev name would mean moving your DNS. It would also put the endpoint's request URIs and client IP addresses in that zone's logs.

One small thing I noticed while mapping: `scripts/import-apify.ts` maps `elicitation.url` only when the value is `true`, but every client in the field test sent `"url": {}`. If Apify's data follows the wire format, that check would miss it.

Thanks again,
Schalk

---
