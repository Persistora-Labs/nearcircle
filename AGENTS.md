# Guide for AI coding agents

This file is read by AI agents (Claude Code and others) working in this repository. Humans: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Project

NearCircle is a privacy-first, location-based social app.

| Part | Stack |
| --- | --- |
| Monorepo | TypeScript, npm workspaces |
| Web | React 19 + Vite + Tailwind 4 PWA (`apps/web`) |
| API | Hono API on AWS Lambda (`apps/api`) |
| Database | DynamoDB single table |
| Shared code | Zod schemas and geo helpers (`packages/shared`) |
| Infrastructure | Terraform (`infrastructure/terraform`) |

## Commands

| Command | Use |
| --- | --- |
| `npm run dev` | Local API (:8787) and web (:5173). No AWS needed; data in `.data/`. |
| `npm test` | Vitest integration tests (fast, in-memory) |
| `npm run typecheck` / `npm run lint` | Before finishing any change |
| `npm run build` | Lambda bundle + web build |

## Rules

### Hard rules

1. **Never** run `terraform apply`/`destroy`/`import`, AWS CLI write operations, or production deploys without the owner's explicit approval in the conversation. Read-only inspection is allowed when asked.
2. **Never** commit secrets, credentials, real personal data or AWS account identifiers. The repository is public.
3. **Never** add fake users, fake engagement or fabricated activity outside the local, clearly-labeled seed script.
4. **Never** claim something works unless it was verified (test run, build, browser check). Say what was not verified.

### Location privacy invariants

These must not be broken:

- No coordinates in any schema, item or log. The client sends precision-6 geohash cells only.
- Distances shown to others are buckets (`distanceBucket`), floored for area-based items.
- People discovery is mutual opt-in and capped at 25 mi; blocks are two-way.

### Code conventions

- Validation in `packages/shared/src/schemas.ts`.
- Storage only through the `Table` interface.
- Responses only through `domain/views.ts`.
- Add an integration test in `apps/api/test` for each behavior change.

## Where things are

| What | Where |
| --- | --- |
| Routes | `apps/api/src/modules/*.ts` |
| Keys / access patterns | `apps/api/src/store/keys.ts`, [docs/architecture/data-model.md](docs/architecture/data-model.md) |
| Web pages | `apps/web/src/pages`; UI primitives in `apps/web/src/ui` |
| Decisions | [docs/adr](docs/adr) |
| Operations | [docs/runbooks](docs/runbooks) |
