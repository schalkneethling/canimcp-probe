<!--
Draft comment for blues/canimcp#32. The owner posts it; the agent does not.
Everything between the two rules below is the comment body.
-->

---

Hi Brandon,

The pilot spec and a sample observation report are ready for your review:

- **Pilot spec:** https://github.com/schalkneethling/canimcp-probe/blob/main/docs/pilot-spec.md
- **Sample observation report:** https://github.com/schalkneethling/canimcp-probe/blob/main/docs/sample-observation-report.json (it validates against the schema sketch in the spec)

The spec answers your six questions from this issue, each with a decision, and the sample was built from a field test with released clients: Claude Code, Cursor, MCP Inspector and `mcp-remote`. Two results stood out. Claude Code 2.1.333 already speaks `2026-07-28` and calls `server/discover`. And MCP Inspector 2.19.0 can speak either protocol era, which shows the probe's main blind spot: a client that can do both stays modern against the probe, so its legacy behaviour is never seen. The spec states that limit and proposes a follow-up.

Nothing on the canimcp side starts until you agree or amend. These are the questions whose answers change the design, each with my recommended default. A yes, a no or an amendment per question is all I need:

1. **Staging.** Should observations be staged in a separate generated tree, `data/observations/<id>.yaml`, or in a new field on each cell? *Recommended: a separate generated tree*, so client records stay human-edited and staging can be regenerated or discarded without touching them.
2. **Yes only.** Should observations only ever produce `yes`? *Recommended: yes*, because a missing declaration is not evidence of no support.
3. **The mapping table.** Does each row of the mapping table (spec, section 3) hold? *Recommended: accept every row as proposed*, with `transport.sse` reported only and no rows for `logging.message`, `subscriptions.listen` or `tasks.*`.
4. **Protocol version.** May an observed protocol revision update a client's top-level `protocolVersion`? *Recommended: forward only*; an observed revision older than the recorded one is flagged, not applied.
5. **Two versions.** Should two client versions count as corroboration only when they come from two distinct reporter labels? *Recommended: yes*; otherwise a maintainer reviews.
6. **Precedence.** Should `observed` never overwrite a `manual`, `submission` or `conformance` cell, with disagreements flagged? *Recommended: yes*, matching how the conformance ingester treats human-owned cells.
7. **Delivery.** Should canimcp pull the published report, or should the probe push pull requests to canimcp? *Recommended: pull*: a scheduled canimcp workflow fetches the report, so the probe needs no write access to canimcp.
8. **Placeholder conformance cells.** Two `conformance` cells in `data/clients/cursor-vscode.yaml` (`tools.listChanged` and `sampling.createMessage`) cite `https://github.com/blues/canimcp/actions/runs/1234567890`, the same placeholder URL as the example in `docs/conformance-format.md`. Should they be removed, re-verified, or left for the precedence flags to surface? *Recommended: remove them back to `unknown`* unless the real run exists, because `observed` cannot overwrite them and Cursor's capabilities were seen on the wire.
9. **Label and badge.** Is "Observed (probe)" the right label, and which badge colour? *Recommended: "Observed (probe)" in teal* (`bg-teal-100 text-teal-800`, with dark-mode variants), which is distinct from the four existing badge colours.
10. **Where to track the work.** Should the canimcp-side work get its own issues in blues/canimcp, or stay in #32? *Recommended: stay in #32*, with each upstream pull request starting "Refs blues/canimcp#32".
11. **Reporter labels.** Is an optional, random reporter label acceptable within the data categories you allowed in #32? *Recommended: yes*: it is opt-in, chosen by the developer, holds no personal detail, and is the only way to tell reporters apart without storing IP addresses.
12. **Hosting.** Would you offer a canimcp.dev subdomain for the endpoint? *Recommended: no*, because a subdomain on your zone would put request URIs and IP addresses in your zone's logs. The endpoint runs on a domain the probe's maintainer controls.

One small thing I noticed while mapping: `scripts/import-apify.ts` maps `elicitation.url` only when the value is `true`, but every client in the field test sent `"url": {}`. If Apify's data follows the wire format, that check would miss it.

Thanks again,
Schalk

---
