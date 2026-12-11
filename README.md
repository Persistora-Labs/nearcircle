# NearCircle

**Find your people. Near you.**

NearCircle is a free, location-aware community for meeting people close by: pickup games, hikes, coding nights, parents' coffee mornings, and the circles that form around them. It is private by design: no one sees your coordinates, your movements or your exact distance.

Built by [Persistora Labs](https://github.com/Persistora-Labs).

> **Status: pre-launch.** The full product runs locally and is covered by tests. Nothing is deployed yet; see [what's verified](#whats-verified) and the [roadmap](ROADMAP.md).

## Features

- **Activities:** create, join or leave; spots limit; discussion; cancel. "Happening near you" leads the home screen.
- **Feeds:** Nearby, Following, For you (shared interests), Trending, Global. Posts support images, hashtags, reactions, comments and saves.
- **Circles:** public, or private with approval; owners/moderators; rules; circle posts and activities.
- **Discovery:**
  - Radius 1–100 mi (or km) or Global.
  - Search across activities, circles, people and #tags.
  - People near you (mutual opt-in, ≤ 25 mi).
  - City landing pages.
- **Safety:** 18+, block, report, auto-hide after 3 reports, moderation queue, emergency takedown, audit log, rate limits.
- **Privacy:**
  - Location is snapped to ~1 km on the device, and distances are buckets ("Within 5 mi").
  - Image metadata (including GPS) is stripped.
  - Data export and account deletion.
- **PWA:** installable, offline shell, light/dark, mobile-first, keyboard and screen-reader friendly.

## Quick start (local, no AWS needed)

Requires Node ≥ 22.

```sh
npm install
npm run seed -- --reset   # optional: dev-only sample accounts and content, clearly marked "[Dev sample]"
npm run dev               # API on http://localhost:8787, web on http://localhost:5173
```

Open http://localhost:5173 and sign in with any email. Local development sign-in sends no message and exists only when `STAGE=local`/`test`. To try moderation, make an account admin:

```sh
npm run grant-admin -w @nearcircle/api -- <username>
```

Local data lives in `.data/` (git-ignored). Delete it, or run `npm run seed -- --reset`, to start over.

| Command | What it does |
| --- | --- |
| `npm run dev` | API + web with hot reload |
| `npm test` | API integration tests (Vitest, in-memory table) |
| `npm run typecheck` | TypeScript across all workspaces |
| `npm run lint` | ESLint |
| `npm run build` | Lambda bundle (`apps/api/dist`) + web build (`apps/web/dist`) |
| `npm run load` | Read-path load test against the local API (see the [scaling plan](docs/architecture/scaling-plan.md)) |

## Repository

```
apps/api          Hono API: modules, domain, store (DynamoDB + in-memory), Lambda + Node entry points
apps/web          React 19 + Vite + Tailwind 4 PWA
packages/shared   Zod schemas, constants, geohash and text helpers shared by both
infrastructure/   Terraform: environment module, staging/production/account roots
docs/             Product, architecture, security, operations, ADRs, runbooks, legal drafts
tests/load        Load test script
```

## Documentation

| Topic | Documents |
| --- | --- |
| Product | [PRD](docs/product/prd.md) · [Competitive analysis](docs/product/competitive-analysis.md) · [MVP prioritization](docs/product/mvp-prioritization.md) · [Launch & growth](docs/growth/launch-plan.md) · [Roadmap](ROADMAP.md) · [Backlog](docs/backlog.md) |
| Architecture | [Overview](docs/architecture/overview.md) · [Data model](docs/architecture/data-model.md) · [API spec](docs/api/api-spec.md) · [Scaling plan](docs/architecture/scaling-plan.md) · [Infrastructure assessment](docs/architecture/infrastructure-assessment.md) · [ADRs](docs/adr) |
| Security & ops | [Threat model](docs/security/threat-model.md) · [Cost estimate](docs/operations/cost-estimate.md) · [Runbooks](docs/runbooks) · [Terraform](infrastructure/terraform/README.md) |
| Legal (drafts, not in effect) | [Privacy](docs/legal/privacy-policy.md) · [Terms](docs/legal/terms-of-service.md) · [Community guidelines](docs/legal/community-guidelines.md) |

## What's verified

| Area | State |
| --- | --- |
| API behavior | ✅ Integration tests through HTTP with the in-memory table |
| Web app | ✅ Type-check and production build; flows checked by hand in a browser (desktop and mobile, light and dark) |
| Local load | ✅ ~1.6–1.8k req/s on one process, p95 8 ms at concurrency 10 (application layer only) |
| DynamoDB adapter, Cognito sign-in, Lambda in AWS | ⬜ Not yet run; first job in staging |
| Terraform | ⬜ `fmt`/`validate` only; never planned or applied |

## Security

Please report vulnerabilities privately; see [SECURITY.md](SECURITY.md).

## License

No license has been chosen yet; all rights reserved by Persistora Labs until one is added.
