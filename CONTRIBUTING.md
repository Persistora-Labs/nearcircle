# Contributing

## Setup

```sh
npm install
npm run seed -- --reset   # optional dev-only sample data
npm run dev
```

Before opening a pull request, run:

```sh
npm run check   # typecheck + lint + tests
npm run build
```

## Ground rules

- **Privacy first.** Never add a field that stores or returns coordinates, exact distances or movement. Location enters the system only as a geohash cell from `packages/shared`. Responses go through the view functions in `apps/api/src/domain/views.ts`.
- **One source of validation.** Request shapes live in `packages/shared/src/schemas.ts` and are used by both the web form and the API.
- **Storage goes through `Table`.** Never call the AWS SDK from a module. Anything you add to `Table` must behave the same in `MemoryTable` and `DynamoTable`.
- **Tests for behavior.** Add an integration test in `apps/api/test` for every new endpoint or rule, through the HTTP layer.
- **No fake people or engagement.** Sample data is for local development only, labeled "[Dev sample]", and the seed script refuses other stages.
- **Accessibility.** Every control has a label; color is never the only signal; keyboard works everywhere.
- **No secrets** in code, tests, fixtures or docs. This repository is public.

## Commits and pull requests

- Small, focused PRs with a description of what changed and how it was verified.
- Infrastructure changes include the `terraform plan` summary, reviewed before any apply. Applying infrastructure and deploying to production require the owner's approval.
