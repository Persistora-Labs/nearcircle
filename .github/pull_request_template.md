## What and why

<!-- What does this change and why? Link the issue if there is one. -->

## How it was verified

<!-- Commands you ran and their actual results; browser checks for UI changes. Say what was not verified. -->

- [ ] `npm run check` (typecheck, lint, tests) passes
- [ ] `npm run build` passes
- [ ] Behaviour changes have an integration test in `apps/api/test`
- [ ] UI changes were checked in a browser, including keyboard use

## Checklist

- [ ] Location privacy invariants hold: no coordinates, exact distances or movement in any schema, item, response or log
- [ ] No secrets, credentials, real personal data or AWS account identifiers
- [ ] No fake users or engagement outside the dev-only seed script
- [ ] Infrastructure changes include the `terraform plan` summary (nothing applied without the owner's approval)
- [ ] Docs and CHANGELOG updated where behaviour changed
