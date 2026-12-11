# Issue backlog

These issues are ready to file on GitHub. Each line is one issue: title, labels, and acceptance criteria. They have **not** been created on GitHub; filing them publishes to the public repo and needs the owner's go-ahead.

Labels: `area:*`, `type:*` (feature, chore, security, docs, bug), `priority:p0`–`p2`, plus milestone names that match the [roadmap](../ROADMAP.md).

## Milestone: Staging

| # | Title | Labels | Acceptance criteria |
| --- | --- | --- | --- |
| 1 | Decide and secure the production domain | `type:chore` `priority:p0` | Domain owned by Persistora Labs; registrar lock and auto-renew on; Route 53 zone id recorded in tfvars (not committed). |
| 2 | Provision dedicated AWS accounts (or approve SCP change) | `area:infra` `priority:p0` | Owner decision recorded; Terraform `plan` runs without access-denied errors. |
| 3 | Bootstrap Terraform state bucket and apply `envs/account` | `area:infra` `priority:p0` | Budget alerts arrive at the alert email (tested); anomaly monitor active; GitHub OIDC provider exists. |
| 4 | Apply `envs/staging` | `area:infra` `priority:p0` | All outputs populated; staging site returns 401 without basic auth and 200 with it. |
| 5 | Configure Google and Apple identity providers | `area:auth` `priority:p0` | Sign-in works for both on staging; Apple private relay email handled; the `COGNITO_PROVIDERS` repository variable lists them so the buttons appear. |
| 6 | Enable the staging deploy pipeline | `area:ci` `priority:p0` | `DEPLOY_ENABLED=true` in the `staging` environment and `STAGING_AUTO_DEPLOY=true` on the repository; a push to `main` deploys; the smoke test passes; a rollback was exercised once. |
| 7 | Verify `DynamoTable` against real DynamoDB | `area:api` `type:test` `priority:p0` | Integration suite runs against a staging table (opt-in job); conditions, transactions, GSIs and TTL behave like `MemoryTable`. |
| 8 | Verify the Cognito token path end-to-end | `area:auth` `type:test` `priority:p0` | Access-token verification, `/v1/session` account creation, onboarding and deletion (incl. Cognito user removal) verified on staging. |
| 9 | Security headers and CSP check on staging | `type:security` `priority:p0` | securityheaders-style scan shows HSTS, CSP, nosniff, frame-ancestors; no CSP violations in normal flows. |
| 10 | Staging load test | `type:test` `priority:p1` | `npm run load` against staging: p95 < 300 ms at 100 req/s, zero 5xx, results committed to `docs/architecture/scaling-plan.md`. |
| 11 | PITR restore drill | `area:infra` `priority:p1` | Restore to a new table completed in staging; timings recorded in the runbook. |

## Milestone: Private beta

| # | Title | Labels | Acceptance criteria |
| --- | --- | --- | --- |
| 12 | Legal review of terms, privacy policy, guidelines | `type:docs` `priority:p0` | Counsel sign-off; "Draft" banners removed; versions dated. |
| 13 | Support, privacy and safety mailboxes | `type:chore` `priority:p0` | Addresses live and referenced in legal docs and the app footer. |
| 14 | Email notifications via SES | `area:api` `type:feature` `priority:p1` | Join, approval and day-before reminders; per-type opt-out in settings; unsubscribe link; SES production access granted. |
| 15 | Recurring activities | `area:activities` `type:feature` `priority:p1` | Weekly/biweekly series; each occurrence joinable independently; organizer can cancel one or all. |
| 16 | Waitlist for full activities | `area:activities` `type:feature` `priority:p1` | Join a waitlist; auto-promote on leave; notification sent. |
| 17 | Open Graph images for activities, posts and circles | `area:web` `type:feature` `priority:p1` | Link previews in WhatsApp/iMessage show title, area and date; no member location beyond the area label. |
| 18 | Interest pages: Open Graph cards and sitemap entries | `area:web` `type:feature` `priority:p2` | `/i/<interest>` and `/city/<place>` pages listed in `sitemap.xml`; share cards render title and emoji. (The pages themselves are built.) |
| 19 | Admin metrics page | `area:admin` `type:feature` `priority:p1` | Weekly activities with ≥ 2 participants, sign-ups by referrer and city, W1/W4 retention; no third-party analytics. |
| 20 | Dependabot / Renovate and scheduled `npm audit` | `type:security` `priority:p1` | Weekly dependency PRs; audit failures open an issue. |
| 21 | Accessibility audit (WCAG 2.2 AA) | `area:web` `priority:p1` | axe-core in CI on key pages; manual screen-reader pass (VoiceOver, NVDA) on onboarding, create and join flows. |
| 22 | Trim web bundle (Zod in main chunk) | `area:web` `type:chore` `priority:p2` | Main chunk < 100 kB gzip; budget enforced in CI. |

## Milestone: Public launch and scale

| # | Title | Labels | Acceptance criteria |
| --- | --- | --- | --- |
| 23 | Following feed fan-out on write | `area:api` `priority:p1` | DynamoDB Streams → inbox items; feed is one query; large-account fallback to read-time merge. |
| 24 | Shard global stream partitions | `area:api` `priority:p2` | Month keys suffixed `#0..#7`; reads merge shards; no behavior change in tests. |
| 25 | Image thumbnails | `area:media` `priority:p1` | 400 px variant at upload; feeds use thumbnails; egress per feed view reduced ≥ 50 %. |
| 26 | Precomputed trending per region | `area:api` `priority:p2` | EventBridge schedule writes the trending list every 5 min; the feed reads one item. |
| 27 | Circle-moderator report handling | `area:safety` `priority:p1` | Moderators see and act on reports about their circle's content; actions audited. |
| 28 | Organizer co-hosts | `area:activities` `priority:p2` | Co-hosts can edit and cancel; shown on the activity page. |
| 29 | Calendar export (.ics) | `area:activities` `priority:p2` | "Add to calendar" for joined activities; no location beyond the meeting-point text. |
| 30 | Cognito tier vs. first-party auth decision | `area:auth` `priority:p1` | ADR written before 8k MAU with the cost and risk comparison. |
| 31 | Direct messages (design + safety review) | `area:messaging` `priority:p2` | Threat model update, rate limits, report-from-message, block integration — before any code. |

## Known API issues (code review, December 2026)

Found while writing [the API spec](api/api-spec.md) and [data model](architecture/data-model.md).
The clear correctness and privacy bugs from that review are fixed and covered by
`apps/api/test/regressions.test.ts`. These remain:

| # | Title | Labels | Acceptance criteria |
| --- | --- | --- | --- |
| 32 | Make account deletion resumable | `area:api` `type:bug` `priority:p0` | Purge runs from a queue (SQS) after a tombstone is written first; a failure part-way is retried to completion; the identity cache cannot resurrect a deleted account; test simulates a failure between steps. |
| 33 | Filter suspended and blocked owners on every read path | `area:safety` `type:bug` `priority:p0` | Tags, circle posts and activities, `/me/saved`, search and `/circles/nearby` apply the same owner filters as the feeds; one shared helper; tests per route. |
| 34 | Idempotency: count quota after the replay check, scope keys to route and body | `area:api` `type:bug` `priority:p1` | A replay does not consume rate-limit quota; reusing a key with a different route or body → `422`; failure to store the result does not allow a duplicate create. |
| 35 | Global circle list pagination | `area:circles` `type:bug` `priority:p1` | `radius=global` never drops circles at a page boundary; cursor resumes after the last returned item; test with > 2 pages. |
| 36 | Clean up search tokens on cancel/remove paths | `area:api` `type:bug` `priority:p2` | Account purge and moderation removal delete `TOK#` items for activities and circles, as cancel does. |
| 37 | Write profile token changes and the user update atomically | `area:api` `type:bug` `priority:p2` | `PATCH /me` and `PUT /me/settings` commit token diffs and the user item in one transaction (or repair on read). |
| 38 | Geo and following queries must follow `lastKey` | `area:api` `type:bug` `priority:p2` | A short page with `lastKey` set is continued, not treated as the end (DynamoDB 1 MB page cap); test with a forced short page. |
| 39 | Remove the unused `radiusParamSchema` | `area:api` `type:chore` `priority:p3` | Deleted from `packages/shared`, or used by the server with matching defaults. |

