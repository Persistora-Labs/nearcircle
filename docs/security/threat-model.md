# Threat model

**Scope:** the web PWA, the API (Lambda), data stores (DynamoDB, S3), identity (Cognito), CI/CD (GitHub Actions to AWS via OIDC).
**Method:** STRIDE per trust boundary, plus privacy and abuse threats specific to a location-based social app.
**Status:** pre-launch. Controls marked ✅ exist in code and are exercised by tests or manual checks. 🟡 marks a control written but not yet deployed or verified in AWS. ⬜ marks a gap.

## Assets

1. **Members' approximate locations** and the ability to infer where someone lives or will be. Highest sensitivity.
2. Identity data: email, date-of-birth outcome, federated subject ids.
3. Content and social graph: posts, activities, circles, follows, blocks, reports.
4. Moderation and audit records.
5. AWS account, deploy pipeline and secrets (cursor HMAC key, IP-hash salt).
6. Availability and cost (a $50/month budget is itself an asset an attacker can drain).

## Trust boundaries

```mermaid
flowchart LR
  A[Browser] -- TLS --> B[CloudFront]
  A -- TLS + Bearer JWT --> C[API Gateway]
  C --> D[Lambda API]
  D --> E[(DynamoDB)]
  D --> F[(S3 media)]
  A -- OAuth PKCE --> G[Cognito]
  H[GitHub Actions] -- OIDC AssumeRole --> I[AWS deploy role]
```

## Location privacy threats

| Threat | Example | Controls |
| --- | --- | --- |
| Precise location capture | Server or logs keep GPS | ✅ The client sends only a precision-6 geohash cell (~1.2 × 0.6 km); there is no coordinate field in any schema. ✅ Image metadata (EXIF GPS) is stripped on device and again on the server. |
| Trilateration | Attacker moves their own location and watches distance labels change, to pinpoint a member | ✅ Distances are buckets ("Within 1/5/10/25 … mi"), never numbers. ✅ Area-based items carry a ~5 mi floor. ✅ People discovery uses a precision-5 area (~4.9 × 4.9 km), opt-in on both sides, capped at 25 mi. ✅ Location changes are limited to 10/day/account. |
| Home inference from activities | Organizer's default activity location reveals their home | ✅ The default is the centre of the organizer's ~5 km area, flagged `approxLocation`, never their own cell. ✅ UI copy asks for public meeting points. |
| Stalking a specific person | Find where someone goes | ✅ No check-ins, live location or timeline of places. ✅ Two-way blocks hide each party from the other everywhere, including people discovery. ✅ Participant lists are visible only to people who joined. |
| Bulk scraping of who is nearby | Enumerate discoverable members per area | ✅ People discovery requires sign-in and opt-in, and is rate-limited (30/hour). 🟡 API Gateway throttling. ⬜ Anomaly detection on discovery volume. |
| Sale or sharing of location | Business pressure | Policy: never sell location; stated in the privacy policy draft. No third-party analytics or ad SDKs are included. |

## STRIDE by component

### Web app (PWA)

| Threat | Controls |
| --- | --- |
| **XSS** stealing tokens (stored in `sessionStorage` when deployed) | ✅ React escapes all user content. ✅ No `innerHTML`; the Markdown renderer builds elements and only allows https/mailto links. 🟡 Strict CSP and security headers via the CloudFront response-headers policy. |
| Open redirect after sign-in | ✅ The `next` parameter is accepted only for same-origin relative paths and followed with client-side navigation. |
| CSRF | ✅ Not applicable: auth uses an `Authorization` header, not cookies. ✅ CORS allowlist on the API. |
| Clickjacking | 🟡 `frame-ancestors 'none'` / `X-Frame-Options: DENY`. |
| Malicious service worker caching private data | ✅ The service worker never caches `/v1` or `/media`; it caches only the shell and hashed assets. |

### API (Lambda)

| STRIDE | Threat | Controls |
| --- | --- | --- |
| Spoofing | Forged tokens | ✅ JWT verification. Cognito: RS256 with JWKS, issuer, client id and `token_use` checked. 🟡 Not exercised against a real pool yet. ✅ Dev HS256 sign-in is **refused at startup** when `STAGE` is staging or production. |
| Spoofing | Suspended account keeps using a valid token | ✅ Account status is loaded on every request; suspended returns 403, deleted returns 401. |
| Tampering | Mass assignment / unexpected fields | ✅ Zod schemas from `packages/shared` on every body and query. Unknown keys are dropped, and server-owned fields are never taken from input. |
| Tampering | Cursor manipulation to read others' data | ✅ Cursors are HMAC-signed and scoped per list; a forged cursor gives 400. |
| Tampering | Duplicate creates on retry | ✅ `Idempotency-Key` on create endpoints. |
| Repudiation | Moderator or member denies an action | ✅ Audit log entries for account, moderation and safety actions, with actor, target, time and a salted IP hash. |
| Information disclosure | Private fields leak in responses | ✅ Responses are built by view functions that never include cell, email, date of birth, IP hash or internal flags. ✅ Errors return a generic message plus a request id. |
| Information disclosure | IDOR (editing or reading someone else's object) | ✅ Every mutating route checks ownership or role (organizer, circle owner/moderator, admin). ✅ Private circle content is visible to members only. Covered by integration tests. |
| Denial of service / cost | Request floods, expensive queries | ✅ Per-feature rate limits per account/IP (e.g. post 10/h, comment 60/h, search 60/min), halved for accounts under 24 h old. ✅ Page size ≤ 50. ✅ Body limits: 64 KB JSON, 1.6 MB images. 🟡 API Gateway stage throttling, optional Lambda reserved concurrency, budget and anomaly alerts. |
| Elevation of privilege | Becoming admin | ✅ Admin is a server-side role flag; there is no API to grant it. Locally, `grant-admin` refuses any stage but local. In AWS, a manual, audited runbook procedure that needs approval. |

### Media

| Threat | Controls |
| --- | --- |
| Malicious files (polyglots, SVG script, decompression bombs) | ✅ Format from magic bytes (JPEG/PNG/WebP only, no SVG). ✅ Dimension and byte limits from headers. ✅ No pixel decoding on the server. ✅ Metadata segments stripped. ✅ Stored keys are random under a per-user prefix. 🟡 Served with `X-Content-Type-Options: nosniff`. |
| Hotlinking / enumeration | ✅ Random keys; no bucket listing. 🟡 Private bucket behind CloudFront OAC. |

### Data stores

| Threat | Controls |
| --- | --- |
| Data loss / corruption | 🟡 DynamoDB PITR (35 days) and deletion protection in production. ⬜ Restore drill. |
| Over-broad access | 🟡 The Lambda role is limited to its table and indexes, its media bucket, its SSM parameters, and two Cognito admin actions. ✅ No long-lived AWS keys anywhere. |
| Inconsistent indexes after partial failure | Known limitation: multi-chunk index maintenance (`writeAll`) is not atomic across chunks; see the [data model](../architecture/data-model.md). Acceptable for search tokens, not for authorization data, which is always written transactionally. |

### CI/CD and supply chain

| Threat | Controls |
| --- | --- |
| Stolen deploy credentials | 🟡 GitHub OIDC with `sub` pinned to `repo:Persistora-Labs@364960938/nearcircle@1492153283:environment:<env>` (immutable subject: owner and repository IDs, so a renamed or re-created repository can't match). The GitHub `staging` environment only accepts deploys from `main`; give `production` the same rule when it is created. No stored AWS keys. The deploy role can only sync the web bucket, invalidate one distribution, and update one function/alias. |
| Unreviewed production deploys | 🟡 The `production` GitHub environment requires a reviewer. CI never runs Terraform; infrastructure is applied manually after review. |
| Compromised dependency | ✅ Lockfile committed and `npm ci` in CI. ✅ Small runtime dependency set (Hono, Zod, jose, AWS SDK). 🟡 `npm audit` and secret scanning in CI. ⬜ Dependabot / Renovate. |
| Secrets committed to a public repo | ✅ `.env*`, `.data/`, tfvars and state are git-ignored. 🟡 Secret scanning (gitleaks) in CI. ✅ Secrets live in SSM Parameter Store. |

## Abuse and safety threats

| Threat | Controls |
| --- | --- |
| Harassment, hate, sexual content | ✅ Reports with reasons. ✅ Auto-hide after 3 distinct reporters pending review. ✅ Moderation queue: dismiss, restore, remove, suspend. ✅ Emergency takedown without a report. ✅ Blocks. |
| Minors | ✅ 18+ gate at onboarding; only the outcome is stored. ✅ "May be under 18" report reason. ⬜ Age assurance beyond self-declaration (a legal review question per jurisdiction). |
| Spam / bot sign-ups | ✅ Rate limits and new-account friction. 🟡 Cognito email verification. ⬜ Bot detection at sign-up. Avoid CAPTCHA vendors that track users; revisit if abuse appears. |
| Fake engagement | ✅ One reaction per member per post, enforced by key design. ✅ Reports deduplicated per reporter. Policy: no fake users or engagement, and dev seed data cannot run outside local. |
| Dangerous meetups | ✅ Safety tips on activity pages ("meet in public…"). ✅ Report flow on activities. ⬜ Organizer verification (manual) post-launch. |

## OWASP Top 10 (2021) mapping

| Category | Status |
| --- | --- |
| A01 Broken access control | ✅ Ownership and role checks on every mutating route; integration tests for private circles, blocks and moderation. |
| A02 Cryptographic failures | ✅ TLS everywhere (CloudFront, API Gateway). ✅ HMAC cursors. ✅ Salted IP hashes. ✅ SSE at rest by default. |
| A03 Injection | ✅ No SQL. DynamoDB expressions are built with placeholders, never string concatenation. ✅ No shell or eval. |
| A04 Insecure design | ✅ Privacy-by-design location model; threat model kept with the code. |
| A05 Security misconfiguration | 🟡 Terraform with Block Public Access, OAC, TLS-only policies, security headers. ✅ Dev auth refused in deployed stages. |
| A06 Vulnerable components | 🟡 `npm audit` in CI. ⬜ Automated updates. |
| A07 Identification & authentication failures | 🟡 Cognito: PKCE, no client secret in the browser, token revocation, user-existence errors suppressed. |
| A08 Software & data integrity failures | ✅ Lockfile. 🟡 OIDC-scoped deploys and environment approvals. |
| A09 Logging & monitoring failures | ✅ Structured error logs with request ids; audit log. 🟡 Alarms to email. |
| A10 SSRF | ✅ The server never fetches user-supplied URLs. |

## Top open items before launch

1. Deploy to staging and verify the 🟡 controls: Cognito token verification, CSP, OAC, IAM scope.
2. External review of the legal drafts, especially age assurance and data-subject rights per jurisdiction.
3. A restore drill from PITR, documented in the runbook.
4. Dependabot/Renovate and a scheduled `npm audit`.
5. An independent security review of the location model and the auth integration.
