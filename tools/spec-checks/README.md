# Spec checks for issue #3

Automated checks for the pilot spec ([`docs/pilot-spec.md`](../../docs/pilot-spec.md)), the sample observation report and the drafted comment for blues/canimcp#32. The scenarios they implement are in [`scenarios/3-pilot-spec.feature`](../../scenarios/3-pilot-spec.feature).

```bash
npm ci
npm test            # every check
npm run validate    # only the Ajv validation of the sample report
npm run typecheck
```

This folder is temporary tooling. When issue #4 scaffolds the repository, these checks move into its test setup.
