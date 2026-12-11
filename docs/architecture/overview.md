# Architecture overview

NearCircle is a **serverless modular monolith**: one TypeScript API, deployed as one Lambda function behind API Gateway, over one DynamoDB table. The React PWA is served from S3 through CloudFront. There is no always-on compute.

## System context

```mermaid
flowchart LR
  user([Member's browser / installed PWA])
  subgraph AWS["AWS us-east-1"]
    cf[CloudFront<br/>nearcircle.com]
    web[(S3: web bucket)]
    media[(S3: media bucket)]
    apigw[API Gateway HTTP API<br/>api.nearcircle.com]
    fn[Lambda: api, alias live<br/>Node 22 arm64]
    ddb[(DynamoDB: single table<br/>5 GSIs, PITR, TTL)]
    cog[Cognito user pool<br/>hosted UI + Google / Apple]
    ssm[(SSM Parameter Store<br/>secrets)]
    cw[CloudWatch logs + alarms<br/>SNS email]
  end
  user -- HTML/JS/CSS, /media/* --> cf
  cf --> web
  cf --> media
  user -- OAuth code + PKCE --> cog
  user -- Bearer JWT, JSON --> apigw --> fn
  fn --> ddb
  fn --> media
  fn -- verify JWT via JWKS --> cog
  fn -- cold start --> ssm
  fn --> cw
```

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/shared` | Zod schemas, constants (interests, limits, places, radii), geohash helpers and text tokenization. Shared by the API and the web app, so validation rules live in one place. |
| `apps/api` | Hono app with feature modules (`users`, `activities`, `posts`, `circles`, `discover`, `safety`, `media`); a domain layer (views, indexing, accounts); and a store layer (`Table` interface with `MemoryTable` and `DynamoTable`). Entry points: `server.ts` (local Node) and `lambda.ts` (AWS). |
| `apps/web` | React 19 + Vite + Tailwind 4 PWA, TanStack Query, react-router with lazy routes. |
| `infrastructure/terraform` | Environment module plus staging, production and account roots. |
| `docs/` | Product, architecture, security, operations, ADRs and runbooks. |

## Key design decisions

Each has an ADR in [`docs/adr`](../adr).

1. **One Lambda, many modules.** A monolith keeps cold starts, IAM and deploys simple for a single maintainer. The module boundaries mean a module can be split out later if one needs different scaling.
2. **DynamoDB single-table design.** Pay-per-request, no connections to manage, predictable latency. All access patterns are known up front. See the [data model](data-model.md).
3. **Geohash cells instead of coordinates.**
   - The client snaps location to a ~1 km cell (precision 6) before sending.
   - The server indexes content in precision-4 ("fine") and precision-3 ("coarse") partitions and answers radius queries by fanning out over the covering cells.
   - Distances shown to people are buckets with floors, never raw values.
4. **Storage-agnostic core.** Every module talks to the `Table` interface. Local development and tests use a file-backed in-memory implementation with the same semantics: conditions, transactions, GSIs and TTL. So the full product runs offline with `npm run dev` and no AWS account.
5. **Deterministic ranking.**
   - "For you" ranks by shared interests.
   - "Trending" ranks by `(1 + reactions + 2 × comments) / (age in hours + 2)^1.5`.
   - People discovery ranks by interest overlap.
   - No paid AI services are used.

## Request lifecycle (API)

1. API Gateway applies stage throttling and CORS, then invokes the `live` alias. Lambda receives HTTP API payload v2.
2. Middleware assigns a request id (echoed in `X-Request-Id`), enforces body-size limits (64 KB for JSON, 1.6 MB for image uploads), and verifies the bearer token:
   - Cognito RS256 via cached JWKS when deployed.
   - Dev HS256 tokens locally.

   It then loads the viewer. Suspended and deleted accounts are rejected.
3. The route handler validates input with the shared Zod schema.
4. It then:
   - applies the per-subject rate limit (an atomic counter item with TTL);
   - applies idempotency (create endpoints honour an `Idempotency-Key`);
   - performs reads/writes through `Table`.
5. Responses are **views**, never raw items:
   - Private fields such as cell, email, date of birth and IP hash are never serialized.
   - Distances become labels such as "Within 5 mi".
6. Errors use one envelope, `{ error: { code, message, fields? } }`. Unexpected errors are logged as structured JSON with the request id and stack, and the client sees a generic message plus the `X-Request-Id` header for support.

## Authentication

| Stage | Mode | Notes |
| --- | --- | --- |
| local / test | `dev` | `POST /v1/auth/dev/login {email}` returns an HS256 token valid for 7 days. The secret is generated once per machine and kept in `.data/` (git-ignored). Startup **refuses** `AUTH_MODE=dev` when `STAGE` is staging or production. |
| staging / production | `cognito` | The web app runs Authorization Code + PKCE against the Cognito hosted UI (Google, Apple or email). The API verifies access tokens against the pool's JWKS, issuer and client id. First call to `POST /v1/session` creates the account record; onboarding then enforces 18+. |

The Cognito path is implemented but **has not been exercised against a real user pool yet**.

## Media pipeline

1. The browser re-encodes a chosen image through a canvas, bounded to 1,600 px. This drops EXIF/GPS metadata.
2. It uploads the bytes to the API.
3. The API identifies the format from magic bytes and checks dimensions and size (≤ 1.5 MB). It strips any remaining metadata segments (EXIF, XMP, IPTC, comments, text chunks) without decoding pixels, then writes to S3 under a per-user prefix.
4. Media is served from CloudFront under `/media/*`. Keys are random; there are no listings.

## Privacy model in one table

| Data | Stored | Shown to others |
| --- | --- | --- |
| Device position | Never. The client sends only a precision-6 cell (~1.2 × 0.6 km). | — |
| Member's area | Cell + human label ("Cary, NC") | Area label (if enabled) and a distance bucket, floored at ~5 mi for area-based items |
| Activity meeting point | Free-text place chosen by the organizer + cell | Meeting point text + distance bucket |
| People discovery | Precision-5 area, only when the member opts in | Only to other opted-in members within 25 mi; distance bucket |
| Date of birth | Never; only "is 18+" | — |
| IP address | Salted hash in audit entries | — |

## Environments

| Env | Hostnames (planned) | Data | Access |
| --- | --- | --- | --- |
| local | `localhost:5173` / `:8787` | `.data/db.json`, seeded "[Dev sample]" accounts | Developer only |
| staging | `staging.nearcircle.com`, API `api.staging.nearcircle.com` | Test accounts only; no production data, ever | Basic-auth at the CloudFront edge + `noindex` |
| production | `nearcircle.com`, `api.nearcircle.com` | Real members | Public; deploys need a manual approval in GitHub |

Seed scripts refuse to run unless `STAGE=local`. Production never contains sample data.

## Observability

- **Logs:**
  - API Gateway JSON access logs give one line per request (status, latency, route).
  - The API writes structured JSON error logs (request id, path, error, stack).
  - No tokens, emails or coordinates are logged.
- **Alarms** (CloudWatch → SNS email):
  - Lambda errors, throttles and p95 duration.
  - API 5xx.
  - DynamoDB throttles and system errors.
- **Cost:** a monthly budget and anomaly detection. See the [cost estimate](../operations/cost-estimate.md).

## What is verified vs. not

| Area | State |
| --- | --- |
| API logic | **Verified locally:** 47 integration tests through the HTTP layer with the in-memory table. |
| Web app | **Verified locally:** type-check, production build, and manual flows in a browser on desktop/mobile, light/dark. |
| Load | **Verified locally:** see the [scaling plan](scaling-plan.md). |
| `DynamoTable` adapter against real DynamoDB | **Not run.** |
| Cognito sign-in, Lambda bundle in AWS, Terraform apply | **Not run.** Blocked on approval, domain ownership, and an AWS account where these services can be managed. |
