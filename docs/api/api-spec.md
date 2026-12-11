# NearCircle HTTP API reference (v1)

Audience: developers integrating the web app or a future mobile client.

This document describes the API as implemented in `apps/api/src` and `packages/shared/src`. Every
statement is meant to be checkable against the code; source references are given as
`file:line` relative to `apps/api/src/` unless another package is named. Where the code is
ambiguous or behaves in a way a client might not expect, that is called out explicitly.

Contents

1. [Conventions](#1-conventions)
2. [Response view types](#2-response-view-types)
3. [Endpoint reference](#3-endpoint-reference)
4. [Known gaps](#4-known-gaps)

---

## 1. Conventions

### 1.1 Base URL and transport

| Item | Behaviour | Source |
|---|---|---|
| Base path | All API routes are mounted under `/v1`. There is no other version. | `app.ts:66-72` |
| Health | `GET /health` → `{ ok: true, stage }` (outside `/v1`); `GET /v1/health` → `{ ok: true }`. | `app.ts:63-64` |
| Unknown route | `404 { error: { code: "not_found", message: "Not found" } }` | `app.ts:74` |
| Request bodies | JSON, except `POST /v1/media/{avatar,post}` which takes raw image bytes. | `modules/media.ts:21-37` |
| Body size | `/v1/media/*`: 1,600,000 bytes; every other `/v1/*` route: 64 KiB (65,536 bytes). Over the limit → `413 too_large`. | `app.ts:50-54` |
| Caching | Every `/v1` response gets `Cache-Control: no-store` unless a handler set one. | `app.ts:56-59` |
| Security headers | `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-site`, `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `Referrer-Policy: no-referrer` (Hono `secureHeaders`, on all routes). | `app.ts:28-36` |
| Timestamps | ISO 8601 strings produced by `Date.toISOString()` (UTC). Exception: `PublicProfile.joinedAt` is `YYYY-MM`. | `modules/users.ts:267` |
| IDs | 26-character, lowercase Crockford base32, time-sortable (ULID layout, monotonic within a millisecond per process). Pattern `^[0-9a-hjkmnp-tv-z]{26}$`. | `lib/ids.ts:15-41` |

### 1.2 CORS

Applied to `/v1/*` only (`app.ts:38-47`):

| Setting | Value |
|---|---|
| Allowed origins | Exact match against `ALLOWED_ORIGINS` (comma-separated env var; default `http://localhost:5173`, `config.ts:56`). Other origins get no CORS allow header. |
| Methods | `GET, POST, PUT, PATCH, DELETE` |
| Request headers | `Authorization, Content-Type, Idempotency-Key, X-Request-Id` |
| Exposed headers | `X-Request-Id` |
| Preflight max age | 600 s |


### 1.3 Authentication

Every `/v1` request passes through `authMiddleware` (`http/middleware.ts:29-64`).

- Header format: `Authorization: Bearer <token>`. The token must match
  `^Bearer ([A-Za-z0-9._~+/=-]{20,4096})$` after trimming (`lib/auth.ts:70-74`). A present but
  malformed header → `401 unauthorized` ("Malformed authorization header").
- **A token that is present but invalid or expired fails the request with `401` on every route,
  including public ones and `/v1/health`.** Omit the header to make an anonymous call.
- A valid token is mapped `identity → account` through the `IDP#<provider>#<subject>` item. If no
  account exists yet (or the account is deleted), the request continues with an identity but no
  viewer; only `POST /v1/session` can use such a request.

Token issuers, selected by `AUTH_MODE` (`config.ts:30-37`):

| Mode | When | Token | Verification |
|---|---|---|---|
| `dev` | Default for `STAGE=local`/`test`. Refused at startup for `staging`/`production`. | HS256 JWT from `POST /v1/auth/dev/login` (issuer `nearcircle-dev`, audience `nearcircle-api`, `sub` = first 32 hex chars of SHA-256 of the lowercased email, `exp` 7 days). | `lib/auth.ts:15-45` |
| `cognito` | Default for `staging`/`production`. | Amazon Cognito **access token** (not the ID token). | RS256 via the pool JWKS; checks issuer, `token_use === "access"`, `client_id` equals the configured app client, `sub` present (`lib/auth.ts:51-68`). |

Account bootstrap: after obtaining a token, call `POST /v1/session` once. It creates the account on
first sign-in and returns `{ me, created }`. A new account has `onboarded: false` and must complete
`POST /v1/me/onboarding` before using member routes.

#### Access levels used in this document

| Label | Meaning | Enforced by |
|---|---|---|
| **Public** | No token required. A valid token personalises the response (block filtering, `joined`, `myReaction`, `distance`, ...). | handler reads `c.get('viewer')` |
| **Identity** | Valid token required; an account is not required. | `POST /v1/session` only |
| **Account** | Signed in with an account; onboarding **not** required. | `viewerOf(c, { onboarded: false })` |
| **Member** | Signed in and onboarded. Otherwise `403 onboarding_required`. | `viewerOf(c)` (`http/middleware.ts:66-77`) |
| **Admin** | Member with `role === "admin"` whose account is not suspended. Otherwise `403 forbidden` ("Administrators only") or `403 account_suspended`. | `requireAdmin` (`http/middleware.ts:79-83`) |
| **+W** (suffix) | Write guard: a `suspended` account gets `403 account_suspended`. Routes without `+W` remain usable while suspended. | `assertWritable` (`lib/guards.ts:115-119`) |

The `admin` role is stored on the user item. The repository only contains a local-data script to
grant it (`grant-admin.ts`); there is no API to grant or revoke roles. Admin routes apply the
write guard, so suspending an admin also removes their moderation access.

### 1.4 Request ids

Every response (all routes) carries `X-Request-Id`. The value is the incoming `x-request-id`
header truncated to 64 characters, or a newly generated id (`app.ts:21-26`). The same id is
logged with unexpected (500) errors (`app.ts:87`).

### 1.5 Errors

Envelope (`app.ts:76-89`, type `ApiErrorBody` in `packages/shared/src/types.ts:127-129`):

```json
{ "error": { "code": "bad_request", "message": "Please check the highlighted fields", "fields": { "location.cell": "Expected a geohash cell of precision 6" } } }
```

`fields` is present only for validation errors. Keys are the zod issue path joined with `.`; an
issue on the whole value uses the key `_`. Only the first message per path is kept
(`context.ts:52-61`).

| Status | `code` | Raised when | Source |
|---|---|---|---|
| 400 | `bad_request` | Validation failure (message "Please check the highlighted fields", with `fields`); other bad input (invalid cursor, radius, limit, place, ...). A body that is not valid JSON → message "Malformed JSON". | `lib/errors.ts:15`, `app.ts:80-85` |
| 401 | `unauthorized` | No viewer on a non-public route; malformed header; invalid/expired token ("Your session has expired. Please sign in again."). | `lib/errors.ts:17`, `lib/auth.ts:42,65` |
| 403 | `forbidden` | Not allowed (generic). | `lib/errors.ts:18` |
| 403 | `onboarding_required` | Member route called before onboarding. | `http/middleware.ts:74` |
| 403 | `account_suspended` | `+W` route called by a suspended account. | `lib/guards.ts:117` |
| 403 | `age_restricted` | Onboarding birth date gives age < 18 or > 120; sticky afterwards. | `modules/users.ts:137-142` |
| 403 | `not_discoverable` | `GET /v1/discover/people` by a viewer who is not discoverable. | `modules/discover.ts:33-35` |
| 404 | `not_found` | Missing, or not visible to this viewer. Content access checks return 404, not 403, so existence is not revealed (`domain/access.ts:16-20`). Exception: private-circle posts/activities/members return 403 to non-members (3.4). | `lib/errors.ts:19` |
| 409 | `conflict` | Generic conflict (e.g. already onboarded, comments closed, activity not open, circle not accepting members, slug could not be reserved, reaction changed concurrently). | `lib/errors.ts:20` |
| 409 | `retry` | `POST /v1/session` lost a race creating the same account. | `modules/users.ts:116` |
| 409 | `username_taken` | Onboarding transaction failed its conditions (`fields.username` set). | `modules/users.ts:177` |
| 409 | `request_in_progress` | Same `Idempotency-Key` is still being processed. | `lib/guards.ts:72` |
| 409 | `duplicate_post` | Same post text (≥ 20 chars) by the same author within 1 hour. | `modules/posts.ts:61-66` |
| 409 | `not_cancellable` | `POST /v1/activities/:id/cancel` on an activity that is not `scheduled`. | `modules/activities.ts` |
| 409 | `not_restorable` | `restore_content` on a target that was `removed` (only auto-hidden content can be restored). | `modules/safety.ts` |
| 409 | `activity_full` | Join failed: full, already started, or no longer scheduled. | `modules/activities.ts:230` |
| 413 | `too_large` | Body over the route's limit (1,600,000 bytes for `/v1/media/*`, 64 KiB otherwise; see 1.1). | `app.ts:50-54` |
| 429 | `rate_limited` | Per-subject limit exceeded (1.8). No `Retry-After` header is set. | `lib/errors.ts:21` |
| 500 | `internal` | Unhandled error. Message: "Something went wrong on our side. Please try again." | `app.ts:86-88` |

### 1.6 Pagination

List endpoints that paginate return the shared `Page<T>` shape (`types.ts:122-125`):

```json
{ "items": [ "..." ], "cursor": "<opaque string or null>" }
```

- Pass the returned value back as the `cursor` query parameter. `cursor: null` means the server
  found nothing further.
- Cursors are produced by `CursorCodec` (`lib/cursor.ts`): `base64url(JSON {s: scope, v: value})`
  + `.` + the first 22 chars of a base64url HMAC-SHA256 over the body, keyed with `CURSOR_SECRET`.
  They are **signed, not encrypted**: a client can decode them but cannot forge or alter them.
  Treat them as opaque; their content is not a contract.
- Rejected with `400 bad_request` ("Invalid cursor") if longer than 2048 chars, malformed, the
  signature does not match, or the scope belongs to a different list.
- A cursor is bound only to a scope name (e.g. `feed-nearby`), not to the other query parameters.
  Clients must resend the same `radius`, `unit`, `place`, `category`, `type`, ... with each page.
- Pages can be shorter than `limit` while `cursor` is non-null, because filtering (status, blocks,
  visibility, author status, radius) happens after the storage query. With DynamoDB a non-null
  cursor can also lead to an empty final page. Keep fetching until `cursor` is `null`.
- `limit` (where supported) is an integer ≥ 1, default 20, silently capped at 50; anything else →
  `400` ("Invalid limit") (`http/params.ts:17-23`). Only `GET /v1/activities/nearby`,
  `GET /v1/feed` and `GET /v1/circles/nearby` read `limit`; other lists use fixed sizes listed per
  endpoint.
- Several list endpoints return `{ items }` with no cursor at all (they return a bounded result).
  These are marked "no pagination" in the endpoint tables.

### 1.7 Idempotency keys

Header: `Idempotency-Key` (`lib/guards.ts:47-82`).

| Aspect | Behaviour |
|---|---|
| Routes | `POST /v1/activities`, `POST /v1/posts`, `POST /v1/circles`, `POST /v1/posts/:id/comments`, `POST /v1/activities/:id/comments`. Other routes ignore the header. |
| Format | `^[A-Za-z0-9_-]{8,64}$`, otherwise `400` ("Invalid Idempotency-Key header"). Optional: without it the request simply runs. |
| Scope | Per account (`IDEM#<uid>#<key>`). **Not** per route and **not** bound to the request body: reusing a key on a different create route or with a different body returns the first stored response. |
| First request | Claims the key (state `pending`), runs, stores the response (state `done`). Both states expire 24 h after the claim. |
| Retry after success | Returns the stored response body with status 201. |
| Concurrent duplicate | `409 request_in_progress`. |
| Failure | The claim is deleted, so the same key can be retried. |
| Checks that run before the key is looked up | Body validation and rate limiting (a replay consumes quota and can get `429`). The duplicate-text check of `POST /v1/posts` runs inside the idempotent block, so a replay of a successful post returns the stored response. |

The web client sends a key only for comment creation (`apps/web/src/components/Feed.tsx:104`).

### 1.8 Rate limits

Fixed windows aligned to the Unix epoch (`floor(nowSec / windowSec)`), counted with an atomic ADD
on a table item (`lib/guards.ts:12-40`). The counter is incremented before the limit is checked,
so rejected requests still count. Over the limit → `429 rate_limited`.

"New account" means the account was created less than 24 h ago; for the routes marked below the
limit is `max(1, floor(limit × 0.5))` (`lib/guards.ts:42-45`).

| Name | Limit / window | Subject | New-account limit | Used by |
|---|---|---|---|---|
| `devLogin` | 20 / 3600 s | client IP | – | `POST /v1/auth/dev/login` |
| `post` | 10 / 3600 s | account | 5 | `POST /v1/posts` |
| `comment` | 60 / 3600 s | account | 30 | `POST /v1/{posts,activities}/:id/comments` |
| `activity` | 10 / 86400 s | account | 5 | `POST /v1/activities` |
| `circle` | 5 / 86400 s | account | 2 | `POST /v1/circles` |
| `follow` | 100 / 86400 s | account | – | `POST /v1/users/:id/follow` |
| `report` | 20 / 86400 s | account | – | `POST /v1/reports` |
| `location` | 10 / 86400 s | account | – | `PUT /v1/me/location` |
| `people` | 30 / 3600 s | account | – | `GET /v1/discover/people` |
| `search` | 60 / 60 s | account | – | `GET /v1/search` |
| `upload` | 30 / 3600 s | account | – | `POST /v1/media/{avatar,post}` |
| `export` | 3 / 86400 s | account | – | `GET /v1/me/export` |
| `reaction` | 300 / 3600 s | account | – | `PUT /v1/posts/:id/reaction` |
| `join` | 60 / 3600 s | account | – | `POST /v1/activities/:id/join` **and** `POST /v1/circles/:id/join` (one shared counter) |

Daily windows therefore reset at 00:00 UTC and hourly windows on the UTC hour. The code comment
says API Gateway throttling caps total traffic (`lib/guards.ts:10`); that configuration is not in
this repository.

### 1.9 Location, radius and units

Location **input** is never a coordinate. The only accepted shape is (`packages/shared/src/schemas.ts:25-27,63-66`):

```json
{ "cell": "dnrgx7", "areaLabel": "Cary, NC" }
```

(`dnrgx7` is the precision-6 cell of the `us-nc-cary` place centre; `"Cary, NC"` is the label the
web client builds for that place.)

- `cell`: a geohash of exactly 6 characters (precision 6, about 1.2 km × 0.6 km), alphabet
  `0123456789bcdefghjkmnpqrstuvwxyz`. Anything else fails validation.
- `areaLabel`: free text, single line after cleaning, 1–60 characters. The server stores and
  displays it as given.
- The web client derives the cell on the device: browser geolocation (low accuracy) is snapped to
  precision 6 before leaving the function, and the label is "Near <place>" if a known place is
  within 40 km, else "Your area" (`apps/web/src/lib/location.ts:18-36`). A mobile client should do
  the same; the API cannot tell how a cell was produced.

Query **origin** for nearby lists (`domain/access.ts:70-78`):

1. `place=<id>` → the precision-6 cell of that public city centre. Valid ids are the 22 entries
   of `PLACES` (`packages/shared/src/constants.ts:139-162`, e.g. `us-nc-cary`, `gb-london`).
   Unknown id → `400` ("Unknown place").
2. otherwise the viewer's stored cell.
3. otherwise `400` ("Set your area to see what is nearby", `fields: { location: "required" }`).
   Anonymous callers must therefore pass `place` (or use `radius=global` where supported).

`radius` and `unit` (`http/params.ts:7-15`):

| Parameter | Behaviour |
|---|---|
| `radius` | A positive finite number, or the literal `global`. Non-positive / non-numeric → `400` ("Invalid radius"). Converted to km and silently capped at `MAX_RADIUS_KM = 161` (100 mi). |
| `unit` | `mi` or `km`. Any other value is ignored. Default: the viewer's `settings.distanceUnit`, or `mi` when anonymous. |
| Default when `radius` is omitted | Endpoint-specific `fallbackMi`; in km mode the default is `fallbackMi × 1.609344` (rounded) km. |

| Endpoint | Default radius | `global` allowed |
|---|---|---|
| `GET /v1/activities/nearby` | 10 mi / 16 km | yes (global upcoming list) |
| `GET /v1/feed?type=nearby` | 25 mi / 40 km | yes (switches to `type=global`) |
| `GET /v1/feed?type=trending` | 25 mi / 40 km | yes (global candidates) |
| `GET /v1/circles/nearby` | 25 mi / 40 km | yes (all circles, newest first) |
| `GET /v1/discover/people` | 10 mi / 16 km | treated as the 41 km cap |

Note: `packages/shared/src/schemas.ts:157-159` defines a `radiusParamSchema` (default 16, max 161)
that the API does not use; the table above is what the server does.

### 1.10 Privacy properties visible in the API

| Property | How it shows up | Source |
|---|---|---|
| No coordinates or cells in responses | View types carry `areaLabel` and `distance` labels, never a cell. `Me` exposes only `hasLocation: boolean`. **Exception:** `GET /v1/me/export` returns the caller's own stored cells (profile cell annotated as approximate; raw `cell` attributes on exported posts and activities). | `packages/shared/src/types.ts:4`, `domain/views.ts:39-53`, `modules/users.ts:478-519` |
| Distance labels, not distances | `distance` is a bucket string such as `"Within 5 mi"` / `"Within 10 km"`, or `"100+ mi"` / `"150+ km"` beyond the last bucket. Buckets: mi `[1, 3, 5, 10, 25, 50, 100]`, km `[2, 5, 10, 15, 25, 50, 100, 150]`. Computed between cell centres in the viewer's unit. | `packages/shared/src/geo.ts:227-239` |
| Distance floors | Posts and circles: the label never reads closer than 8 km (`AREA_FLOOR_KM`), i.e. "Within 5 mi" / "Within 10 km". Activities: true bucket, except activities placed at the organizer's area (`approxLocation`), which use the 8 km floor. People: floor 8 km (`PEOPLE_MIN_DISTANCE_KM`). | `domain/views.ts:22,87-91,122,154,204`, `modules/discover.ts:20,68` |
| `distance` is `null` | when the viewer has no stored cell (including anonymous callers using `place`) or the content has no cell. | `domain/views.ts:87-89` |
| Coarse placement of person-derived content | Posts are stored at the author's precision-5 area (~4.9 km) or the circle's area; circles at precision 5; activities created without a `location` at the centre of the organizer's precision-5 area. | `modules/posts.ts:75-80`, `modules/circles.ts:42-43`, `modules/activities.ts:38-44` |
| Area labels | `areaLabel` is the client-supplied label. Profiles show it only with full visibility and `settings.showArea`. Posts copy the author's label when the post has a location (independent of `showArea`); circle posts have `areaLabel: null`. | `modules/users.ts:266`, `modules/posts.ts:93` |
| People discovery | Opt-in on both sides (`settings.discoverable`), max 30 results, no pagination, rate limited, radius capped at 41 km. | `modules/discover.ts:25-71` |
| Birth date | Used only for the age check; not stored. | `modules/users.ts:138-143` |
| Email | Never returned by views (only in the caller's own export). Stored only for `dev` identities; the Cognito verifier does not extract an email. | `modules/users.ts:105`, `lib/auth.ts:63` |
| Image metadata | Uploads are re-written without EXIF/XMP/text chunks (see 3.7). | `lib/images.ts` |

---

## 2. Response view types

Defined in `packages/shared/src/types.ts`; built in `domain/views.ts`. Stored items never leave the
API as-is.

| Type | Fields |
|---|---|
| `UserSummary` | `id, username, displayName, avatarUrl \| null`. Deleted (or missing) accounts render as `{ id: "deleted", username: "deleted", displayName: "Deleted account", avatarUrl: null }` (`views.ts:24-37`). |
| `Me` | `UserSummary` + `bio, interests, areaLabel, hasLocation, onboarded, role ("user"\|"admin"), settings, followerCount, followingCount, createdAt`. |
| `Settings` | `discoverable: boolean, profileVisibility: "public"\|"members"\|"private", distanceUnit: "mi"\|"km", showArea: boolean, allowFollows: boolean`. Defaults: `false, "members", "mi", true, true` (`schemas.ts:46-61`). |
| `PublicProfile` | `UserSummary` + `bio, interests, areaLabel, joinedAt (YYYY-MM), followerCount, followingCount, isFollowing, isSelf, isBlocked, visibility ("full"\|"limited")`. |
| `ActivityView` | `id, title, description, category, interests, startsAt, endsAt \| null, venueName, areaLabel, distance \| null, maxParticipants, participantCount, commentCount, status ("scheduled"\|"cancelled"\|"removed"), organizer: UserSummary, circle: {id,name,slug} \| null, joined, isOrganizer, createdAt, shareUrl`. Stored status `hidden` is reported as `removed`; title/description are **not** blanked for removed/hidden activities (`views.ts:106-134`). |
| `PostView` | `id, body, hashtags, interests, imageUrls, author, areaLabel, distance, circle, reactionCounts (only non-zero types), myReaction \| null, commentCount, saved, createdAt, status ("published"\|"hidden"\|"removed"), shareUrl`. When `status !== "published"`, `body` is `""` and `hashtags`/`imageUrls` are empty (`views.ts:136-165`). |
| `CommentView` | `id, body, author, parentId (the reply target, \| null), createdAt, removed`. Non-published comments have `body: ""`, `removed: true`. |
| `CircleView` | `id, slug, name, description, visibility ("public"\|"private"), interests, rules, areaLabel, distance, memberCount, membership ("none"\|"pending"\|"member"\|"moderator"\|"owner"), createdAt, shareUrl`. |
| `PersonSuggestion` | `UserSummary` + `bio` (empty if the person's profile is private), `sharedInterests`, `distance` (never null). |
| `NotificationView` | `id, kind, actor: UserSummary \| null, text, link, createdAt, read`. `kind` ∈ `follow, activity_join, activity_update, comment, reaction, circle_join, moderation`. Activity cancellations use `activity_update`. `link` is a web-app path (`/u/<username>`, `/a/<id>`, `/p/<id>`, `/c/<slug>`, `/guidelines`). |

URLs: `avatarUrl`/`imageUrls` are `${MEDIA_BASE_URL}/<key>`; `shareUrl` is
`${PUBLIC_BASE_URL}/a/<id>`, `/p/<id>` or `/c/<slug>` (`views.ts:31-32,132,162,208`).

Enumerations (`packages/shared/src/constants.ts`):

- Interests (33 ids): `badminton, cricket, tennis, pickleball, basketball, soccer, volleyball, running, cycling, hiking, camping, climbing, kayaking, coffee, board-games, food, travel, new-in-town, language-exchange, tech, startups, ai, networking, design, photography, music, books, culture, volunteering, parents, pets, fitness, yoga`.
- Activity categories (12): `sports, outdoors, social, games, tech, startups, fitness, culture, professional, volunteering, travel, other`.
- Reactions (5): `like, love, haha, wow, cheer`.
- Report reasons (9): `spam, harassment, hate, impersonation, safety, sexual, minor, privacy, other`.

Text inputs are normalised before length checks (`packages/shared/src/text.ts:11-19`): NFC,
control and bidi-override characters removed, trimmed; single-line fields collapse all whitespace
to one space; multi-line fields normalise newlines and collapse 3+ newlines to 2.

---

## 3. Endpoint reference

Paths below omit the `/v1` prefix. "Src" is the handler's line.

### 3.1 Accounts, profiles, follows, blocks, notifications (`modules/users.ts`)

| Method & path | Access | Request | Response | Src |
|---|---|---|---|---|
| `POST /auth/dev/login` | Public; **exists only when `AUTH_MODE=dev`** | `{ email }` (valid email, ≤ 254) | `{ token }` | 55 |
| `POST /session` | Identity | optional `{ ref }` | `201 { me, created: true }` or `200 { me, created: false }` | 63 |
| `GET /me` | Account | – | `{ me }` | 125 |
| `POST /me/onboarding` | Account +W, not yet onboarded | onboarding body | `{ me }` | 131 |
| `GET /usernames/:name/available` | Public | – | `{ available, reason }` | 184 |
| `PATCH /me` | Member +W | profile body | `{ me }` | 194 |
| `PUT /me/location` | Member +W | `{ cell, areaLabel }` | `{ me }` | 213 |
| `DELETE /me/location` | Member +W | – | `{ me }` | 226 |
| `PUT /me/settings` | Member +W | full `Settings` | `{ me }` | 235 |
| `GET /users/:username` | Public | – | `{ profile: PublicProfile, canFollow }` | 252 |
| `GET /users/:username/posts` | Public | `cursor` | `Page<PostView>` (20/page) | 278 |
| `GET /users/:username/activities` | Public | – | `{ items: ActivityView[], cursor: null }` (≤ 20) | 304 |
| `POST /users/:id/follow` | Member +W | – | `{ following: true }` | 324 |
| `DELETE /users/:id/follow` | Member +W | – | `{ following: false }` | 361 |
| `GET /me/following` | Member | – | `{ items: UserSummary[] }`, no pagination | 376 |
| `GET /me/followers` | Member | – | `{ items: UserSummary[] }`, no pagination | 383 |
| `POST /users/:id/block` | Account +W | – | `{ blocked: true }` | 392 |
| `DELETE /users/:id/block` | Account +W | – | `{ blocked: false }` | 426 |
| `GET /me/blocks` | Account | – | `{ items: UserSummary[] }`, no pagination | 432 |
| `GET /notifications` | Member | – | `{ items: NotificationView[], unread }`, no pagination | 446 |
| `POST /notifications/read` | Member | – | `{ ok: true }` | 470 |
| `GET /me/export` | Account | – | export document (attachment) | 478 |
| `DELETE /me` | Account (suspended allowed) | `{ confirm }` | `{ deleted: true }` | 521 |

Notes

- **`POST /auth/dev/login`** — rate limit `devLogin` per IP. No password: any email gets a token.
  Local/test only.
- **`POST /session`** — If the identity already maps to an account, returns it (`200`,
  `created: false`). Otherwise creates the identity mapping, the user item and the private item in
  one transaction and writes audit `account.create`. `ref`: a username from a share link; used only
  if it matches `^[a-z0-9._]{3,24}$` and names a live (not held) username; stored as `referredBy`
  on the private item. A non-JSON or empty body is accepted. Errors: `401` without a valid token,
  `409 retry` on a creation race, `409 deletion_pending` while this identity's previous account is
  still being purged.
- **`POST /me/onboarding`** body (`schemas.ts:69-78`):

  | Field | Type / constraint |
  |---|---|
  | `username` | trimmed + lowercased; 3–24 chars; `^[a-z0-9](?:[a-z0-9_.]*[a-z0-9])?$`; no `..`; not in `RESERVED_USERNAMES` and must not contain `nearcircle`, `admin`, `moderator` or `official` (`text.ts:34-44`) |
  | `displayName` | single line, 1–50 |
  | `birthDate` | ISO date `YYYY-MM-DD` |
  | `bio` | optional, multi-line, ≤ 280 |
  | `interests` | 1–15 interest ids, de-duplicated |
  | `location` | `{ cell, areaLabel }` (1.9) |
  | `settings` | optional partial `Settings`, merged over the defaults |
  | `acceptTerms` | must be `true` |

  Errors: `409 conflict` if already onboarded; `403 age_restricted` if age < 18 or > 120 (the
  outcome is recorded as `ageBlockedAt` and every later attempt is refused); `409 username_taken`.
  Side effects: username reservation, search tokens, people-discovery index entry (if
  discoverable), `ageVerified`, `termsAcceptedAt`, `termsVersion = "2026-12-draft"`.
- **`GET /usernames/:name/available`** — always `200`. Invalid names return
  `{ available: false, reason: <validation message> }`. A username held after an account deletion
  is unavailable until its 30-day hold expires. Not rate limited.
- **`PATCH /me`** body (`schemas.ts:81-86`): `displayName?` (1–50), `bio?` (≤ 280), `interests?`
  (1–15), `avatarKey?` (string ≤ 200 or `null`). A non-null `avatarKey` must match
  `avatars/<your uid>/<26-char id>.<jpg|png|webp>` (otherwise `400` "Invalid avatar"); its existence
  in the media store is not checked. Replacing or clearing the avatar deletes the old object. The
  username cannot be changed.
- **`PUT /me/location`** — rate limit `location`. Updates the people-discovery index.
  **`DELETE /me/location`** clears `cell`/`areaLabel` and removes the index entry (not rate
  limited).
- **`PUT /me/settings`** — all five fields required. Setting `profileVisibility: "private"`
  removes the account from people search; `discoverable` controls the people-discovery index.
- **`GET /users/:username`** — `404` if the username is unknown, held, deleted, or the account is
  not onboarded. "Full" visibility when: self, or not blocked (either direction) and
  `profileVisibility` is `public`, or `members` with any signed-in viewer. Limited profiles have
  empty `bio`/`interests`, `areaLabel: null` and zero counts. `areaLabel` additionally requires
  `settings.showArea`. `isBlocked` is true if **either** party blocked the other. `canFollow`
  requires a viewer, not self, not blocked, `allowFollows`. A suspended account's profile, posts
  and activities return `404` to everyone except the account itself and admins.
- **`GET /users/:username/posts`** — newest first, 20 per page, only `published` posts with
  `visibility: "public"` (posts in private circles are excluded). Returns an empty page if
  blocked, if the profile is `private`, or `members` and the caller is anonymous (self always
  sees their own).
- **`GET /users/:username/activities`** — up to 20 activities organized by the user with start
  time ≥ now − 2 h, ascending; only `scheduled` + `public`. Empty under the same rules as
  `/posts` (blocked, `private`, or `members` with an anonymous caller). `cursor` is always `null`.
- **`POST /users/:id/follow`** — `:id` is a user id. `404` if the target is not active or not
  onboarded; `400` for self; `403` if blocked either way or the target has `allowFollows: false`;
  `429` (`follow`). Already following → `200` with no change. Side effects: both counters,
  notification `follow` to the target.
- **`DELETE /users/:id/follow`** — always `200`; counters change only if an edge existed.
- **`GET /me/following`, `GET /me/followers`** — reads up to 500 edges, loads the users and returns only `active`
  ones. Order is not specified.
- **`POST /users/:id/block`** — `400` for self, `404` if the id is unknown. Severs follow edges in
  both directions (with counters). Audit `user.block`. A block hides content in both directions
  wherever the block set is consulted (`domain/views.ts:62-73`). **`DELETE /users/:id/block`** has
  no audit entry.
- **`GET /me/blocks`** — up to 1000 entries; `id` is always the real blocked id, even if that
  account was deleted.
- **`GET /notifications`** — the 50 newest notifications; items past their TTL and items whose
  actor is blocked are dropped. `read` is `createdAt <= notificationsReadAt`; `unread` counts only
  within those 50. **`POST /notifications/read`** sets `notificationsReadAt = now` (marks all
  read).
- **`GET /me/export`** — rate limit `export`; audit `account.export`; header
  `Content-Disposition: attachment; filename="nearcircle-export.json"`. Top-level keys:
  `exportedAt, notice, profile, account, following, followers, blocked, savedPosts, notifications,
  posts, comments, activitiesOrganized, activitiesJoined, circles, reactions`. Stored items are
  returned with key and index attributes (`pk, sk, gsi*`, `tokens`) stripped. `account` is the
  private item (provider, subject, email for dev identities, `ageVerified`, terms fields,
  `referredBy`, `ageBlockedAt`). Posts the user deleted earlier are included as `removed` with
  an empty body (an author's deletion erases text, hashtags and image keys; see
  [Other deletions](../architecture/data-model.md#other-deletions)). Pending circle requests,
  reports filed and the contents of saved posts are not included.
- **`DELETE /me`** — body `{ confirm }`; must equal the username (trimmed, case-insensitive), or the
  literal `delete` for accounts that never chose a username; otherwise `400` with
  `fields.confirm`. Writes audit `account.delete`, then tombstones the account (it is gone for
  every reader from this point) and queues the purge, which runs and retries outside the request
  (see [Account deletion](../architecture/data-model.md#account-deletion)). `503 unavailable` if
  the purge could not be queued; the tombstone is then undone and nothing was removed. Not
  idempotent and not rate limited.

### 3.2 Activities (`modules/activities.ts`)

| Method & path | Access | Request | Response | Src |
|---|---|---|---|---|
| `POST /activities` | Member +W; `Idempotency-Key` | activity body | `201 { activity: ActivityView }` | 22 |
| `GET /activities/nearby` | Public | `radius, unit, place, category, interest, limit, cursor` | `Page<ActivityView>` | 104 |
| `GET /activities/:id` | Public | – | `{ activity }` | 173 |
| `GET /activities/:id/participants` | Member; organizer, participant or admin | – | `{ items: (UserSummary & { role })[] }`, no pagination | 180 |
| `POST /activities/:id/join` | Member +W | – | `{ joined: true }` | 193 |
| `DELETE /activities/:id/join` | Member +W | – | `{ joined: false }` | 241 |
| `POST /activities/:id/cancel` | Member +W; organizer or admin | – | `{ cancelled: true }` | 258 |
| `GET /me/activities` | Member | `when=upcoming\|past` | `{ items: ActivityView[] }`, no pagination | 283 |

Notes

- **`POST /activities`** body (`schemas.ts:88-110`):

  | Field | Type / constraint |
  |---|---|
  | `title` | single line, 3–100 |
  | `description` | multi-line, 0–4000 |
  | `category` | one of the 12 category ids |
  | `interests` | ≤ 3 interest ids, default `[]` |
  | `startsAt` | ISO datetime with offset; server requires ≥ now + 5 min and ≤ now + 180 days (`400` with `fields.startsAt`) |
  | `endsAt` | optional ISO datetime; after `startsAt` and at most 14 days later |
  | `venueName` | single line, 1–120 |
  | `location` | optional `{ cell, areaLabel }`. If omitted, the activity is placed at the centre of the organizer's precision-5 area, labelled with the organizer's `areaLabel` minus a leading "Near ", and marked `approxLocation` (distance floor applies). `400` (`fields.location`) if the organizer has no area. |
  | `maxParticipants` | integer 2–500 |
  | `circleId` | optional, ≤ 40 chars. Circle must exist and not be `removed` (`404`); caller must be an active member (`403` "Join the circle first"). In a **private** circle the activity gets `visibility: "circle"`. |

  Rate limit `activity`. The organizer is added as the first participant (`participantCount: 1`).
  Only `public` activities are written to the geo, global-upcoming and search indexes.
- **`GET /activities/nearby`** — soonest first. Returns `scheduled` activities whose end
  (`endsAt`, or `startsAt + 3 h` if no end) is in the future and whose organizer is not blocked and
  is `active`; `category` and `interest` filter exactly (unknown id → `400`). Geo mode (default): the first page
  starts at activities that began up to 2 h ago; only activities within the radius of the origin
  (1.9). `radius=global`: walks the month-partitioned global list from the month of now − 2 h up
  to the month of now + 180 days, starting after now − 2 h; `place` is ignored. Activities in
  private circles never appear.
- **`GET /activities/:id`** — `404` if missing; if `removed`/`hidden` (except for the organizer and
  admins); if the organizer is blocked either way or suspended (admins exempt); or if
  `visibility: "circle"` and the caller is not an active member.
- **`GET /activities/:id/participants`** — same visibility as above, and only the organizer,
  current participants and admins may list them (`403` "Join the activity to see who's going");
  up to 500 participants;
  blocked and deleted users omitted; `role` is `organizer` or `participant`.
- **`POST /activities/:id/join`** — `409 conflict` if not `scheduled`; rate limit `join`; joins
  atomically only if still `scheduled`, `participantCount < maxParticipants` and `startsAt > now`.
  Already joined → `200 { joined: true }`; otherwise failure → `409 activity_full`. Notifies the
  organizer (`activity_join`).
- **`DELETE /activities/:id/join`** — `404` if the activity does not exist; `400` for the
  organizer ("Organizers cancel the activity instead of leaving"); otherwise always `200`.
- **`POST /activities/:id/cancel`** — `404` / `403` ("Only the organizer can cancel");
  `409 not_cancellable` unless the activity is `scheduled` (so removed, hidden or already
  cancelled activities cannot be cancelled, and repeats send no notifications). Sets
  `status: "cancelled"`, removes the activity from geo/global indexes and search tokens, and
  notifies every participant (including the organizer when an admin cancels) with kind
  `activity_update` and text `cancelled “<title>”`.
- **`GET /me/activities`** — activities the caller joined (organized ones included), up to 50.
  `upcoming` (default): start ≥ now − 3 h, ascending. `past`: start < now − 3 h, descending.
  Excludes `removed`; `hidden` ones appear only to their organizer (shown as `removed`);
  `cancelled` ones are returned.

### 3.3 Posts, reactions, saves, comments, feeds, tags (`modules/posts.ts`)

| Method & path | Access | Request | Response | Src |
|---|---|---|---|---|
| `POST /posts` | Member +W; `Idempotency-Key` | post body | `201 { post: PostView }` | 41 |
| `GET /posts/:id` | Public | – | `{ post }` | 120 |
| `DELETE /posts/:id` | Account; author, admin, or owner/moderator of the post's circle | – | `{ removed: true }` | 127 |
| `PUT /posts/:id/reaction` | Member +W | `{ type }` | `{ reaction: type }` | 143 |
| `DELETE /posts/:id/reaction` | Member +W | – | `{ reaction: null }` | 179 |
| `PUT /posts/:id/save` | Member | – | `{ saved: true }` | 195 |
| `DELETE /posts/:id/save` | Member | – | `{ saved: false }` | 210 |
| `GET /me/saved` | Member | `cursor` | `Page<PostView>` (20/page) | 216 |
| `GET /posts/:id/comments`, `GET /activities/:id/comments` | Public | `cursor` | `Page<CommentView>` (50/page) | 250 |
| `POST /posts/:id/comments`, `POST /activities/:id/comments` | Member +W; `Idempotency-Key` | `{ body, parentId? }` | `201 { comment: CommentView }` | 270 |
| `DELETE /posts/:id/comments/:commentId`, `DELETE /activities/:id/comments/:commentId` | Account; comment author, parent owner, admin, or circle owner/moderator | – | `{ removed: true }` | 311 |
| `GET /feed` | Public (`type=following`: Member) | `type, radius, unit, place, interest, limit, cursor` | `Page<PostView>` | 328 |
| `GET /tags/:tag` | Public | `cursor` | `Page<PostView>` (20/page) | 424 |

Notes

- **`POST /posts`** body (`schemas.ts:113-121`):

  | Field | Type / constraint |
  |---|---|
  | `body` | multi-line, 0–2000 |
  | `imageKeys` | ≤ 4 strings (≤ 200 each), default `[]`; each must match `posts/<your uid>/<26-char id>.<jpg|png|webp>` (`400` "Invalid image"); existence is not checked |
  | `interests` | ≤ 3 interest ids, default `[]` |
  | `circleId` | optional, ≤ 40; circle must exist and not be `removed` (`404`), caller must be an active member (`403`) |
  | `shareLocation` | boolean, default `true` |
  | (refinement) | body or at least one image required ("Write something or add a photo", `fields._`) |

  Rate limit `post`. Then, if the body has ≥ 20 characters and the same author posted the same text
  (case-insensitive SHA-256) within the last hour → `409 duplicate_post`. The check runs inside
  the idempotent block, so a replay with the same `Idempotency-Key` returns the original response.
  Server-derived fields: `hashtags` (up to 10, `#` + 2–40 letters/digits/underscore, lowercased);
  `interests` = request interests plus hashtags that are interest ids, de-duplicated, first 3.
  Location: in a circle → the circle's area (or none for a global circle); else if
  `shareLocation` and the author has an area → the author's precision-5 area; else none. A post in a
  **private** circle gets `visibility: "circle"`. Indexing: public posts with a location go into
  the geo index; posts outside circles go into the daily global stream (regardless of location);
  public posts get hashtag and interest references; circle posts go into the circle's list.
- **`GET /posts/:id`** — `404` if missing; if not `published` (except author/admin); if the author
  is blocked either way or suspended (admins exempt); if circle-only and the caller is not an
  active member.
- **`DELETE /posts/:id`** — `404` if missing or already `removed`; `403` otherwise unauthorised.
  Sets `removed`, removes the post from geo, global and circle indexes (it stays in the author's
  own list), deletes the images from the media store. Audit `post.remove` when the remover is not
  the author. When the author deletes, the stored body, hashtags and image keys are erased too;
  a removal by a moderator keeps the text for review.
- **`PUT /posts/:id/reaction`** — body `{ type }` (one of 5 reaction ids). Post must be viewable
  (as `GET /posts/:id`). Rate limit `reaction` (counted even when the reaction is unchanged). Same
  type as before → no-op. Changing type moves the counter; a first reaction increments
  `reactionTotal` and notifies the author (`reaction`). Concurrent change → `409 conflict`.
- **`DELETE /posts/:id/reaction`** — always `200`; no visibility check.
- **`PUT /posts/:id/save`** — post must be viewable; re-saving moves it to the top of
  `GET /me/saved`. **`DELETE /posts/:id/save`** always `200`.
- **`GET /me/saved`** — newest save first. Saving grants no access: the list applies the audience
  rules of `GET /posts/:id` to every saved post, without its author and admin exceptions. Dropped
  from the list: posts that are not `published` (removed or hidden), posts whose author is blocked
  (either direction) or not `active` (suspended, deleted or being deleted), and
  `visibility: "circle"` posts unless the caller is an active member of that circle now (so posts
  in a private circle the caller has left disappear). The save records are kept. Filtering
  happens after the page is read and the cursor follows the unfiltered page, so a page can hold
  fewer than 20 items (even none) while `cursor` is not `null`.
- **Comments `GET`** — the parent must be viewable (rules of `GET /posts/:id` /
  `GET /activities/:id`, `404` otherwise). Oldest first. Comments by blocked users (either
  direction) are omitted; removed/hidden comments are returned as `removed: true` with empty body.
  The thread is flat: `parentId` is only a reference.
- **Comments `POST`** — body: `body` multi-line 1–1000; `parentId` optional, must be a 26-char id
  if present (`400` "Invalid reply target"); it is not checked to exist or to belong to this
  parent. `409 conflict` "Comments are closed" if the post is not `published` / the activity is not
  `scheduled`. `404` if the parent owner is blocked. Rate limit `comment`. Side effects:
  `commentCount + 1` on the parent, notification `comment` to the parent's owner (repliers to a
  comment are not notified).
- **Comments `DELETE`** — parent must be viewable; `404` if the comment is missing or already
  `removed`. Sets `removed`, erases the body and decrements the parent's `commentCount` in one
  transaction (a concurrent second delete changes nothing); no audit entry.
- **`GET /feed`** — `type` ∈ `nearby` (default), `following`, `trending`, `global`, `interest`
  (other values → `400` with `fields._`). All types return only `published`, `visibility: "public"`
  posts by non-blocked, `active` authors, except as noted.

  | `type` | Source and order | Cursor |
  |---|---|---|
  | `nearby` | Geo index around the origin (1.9), newest first. `radius=global` switches to `global`. Default radius 25 mi. | yes |
  | `global` | Daily global streams, newest first, walking back from today to 14 days ago. Contains posts not in a circle. | yes |
  | `following` | Posts by the caller and at most 400 followees (the cap of 300 is checked after each 200-item page; any further followees are ignored), newest first. Includes the caller's own private-circle posts. Requires Member (`401`/`403` otherwise). | yes |
  | `trending` | Up to 200 candidates — from the geo index (posts < 72 h old) if a radius is given and the caller has an area or passes `place`; otherwise from the global streams (posts < 48 h old). Ranked by `(1 + reactionTotal + 2·commentCount) / (ageHours + 2)^1.5` (`posts.ts:33-36`). | offset-based; stops at 200 |
  | `interest` | Posts referenced under `interest=<id>` (or, if absent, the caller's first 5 interests) for the current and the previous calendar month, newest first. Unknown interest → `400`. Anonymous without `interest` → empty. | yes |
- **`GET /tags/:tag`** — `tag` is lowercased and must match `^[\p{L}\p{N}_]{2,40}$` (`400`
  "Invalid hashtag"). Newest first, 20 per page; `published`, public, non-blocked. Author status is
  **not** checked here (unlike `/feed`).

### 3.4 Circles (`modules/circles.ts`)

| Method & path | Access | Request | Response | Src |
|---|---|---|---|---|
| `POST /circles` | Member +W; `Idempotency-Key` | circle body | `201 { circle: CircleView }` | 28 |
| `GET /circles/nearby` | Public | `radius, unit, place, interest, limit, cursor` | `Page<CircleView>` | 98 |
| `GET /me/circles` | Member | – | `{ items: CircleView[] }`, no pagination | 138 |
| `GET /circles/:slug` | Public | – | `{ circle: CircleView, owner: UserSummary }` | 145 |
| `GET /circles/:id/posts` | Public circle: Public. Private: active members | `cursor` | `Page<PostView>` (20/page) | 162 |
| `GET /circles/:id/activities` | as above | – | `{ items: ActivityView[] }` (≤ 30), no pagination | 183 |
| `POST /circles/:id/join` | Member +W | – | `{ membership: "member" \| "pending" }` | 193 |
| `DELETE /circles/:id/join` | Member +W | – | `{ membership: "none" }` | 233 |
| `GET /circles/:id/members` | Member; private circles: active members | – | `{ items: (UserSummary & { role, status })[] }`, no pagination | 246 |
| `POST /circles/:id/members/:uid/approve` | Member +W; circle owner/moderator | – | `{ status: "active" }` | 268 |
| `DELETE /circles/:id/members/:uid` | Member +W; circle owner/moderator | – | `{ removed: true }` | 287 |
| `PUT /circles/:id/members/:uid/role` | Member +W; circle owner | `{ role: "moderator" \| "member" }` | `{ role }` | 302 |
| `PATCH /circles/:id` | Member +W; circle owner/moderator | `{ description?, rules? }` | `{ circle }` | 313 |

Note the identifier: `GET /circles/:slug` takes the **slug**; every other circle route takes the
**id**.

Notes

- **`POST /circles`** body (`schemas.ts:129-137`):

  | Field | Type / constraint |
  |---|---|
  | `name` | single line, 3–60 |
  | `description` | multi-line, 0–4000 |
  | `visibility` | `public` or `private` |
  | `interests` | 1–5 interest ids |
  | `rules` | ≤ 10 single-line strings of 1–200, default `[]` |
  | `location` | optional: `{ cell, areaLabel }`, or the literal `"area"` (use the creator's stored area; `400` `fields.location` if none). Omit for a global circle (no location). The stored cell is truncated to precision 5. |

  Rate limit `circle`. The slug is `slugify(name)` (≤ 48 chars, `circle` if empty); on collision the
  server tries `-2` … `-5`, then a random 6-hex suffix; after 6 failures → `409 conflict`. The
  creator becomes `owner`. All circles (public and private) are listed in the global circle list,
  the geo index (if they have a location) and search.
- **`GET /circles/nearby`** — only `active` circles; `interest` filters by exact interest id (not
  validated). Geo mode: newest circles first within the radius. `radius=global`: newest first over
  all circles. **Within each page the items are then re-sorted by `memberCount` descending.** In
  global mode the server reads `2 × limit` items, keeps the first `limit` accepted ones, and
  returns a cursor only when the storage page reported more data; when one storage page holds
  more than `limit` accepted circles and no further data, the surplus circles are never returned
  (`circles.ts:111-120`). Circles of blocked owners are not filtered.
- **`GET /me/circles`** — active memberships (up to 200), `active` circles only.
- **`GET /circles/:slug`** — slug is lowercased. `404` if unknown, `removed`, or `hidden` (admins
  can see hidden). `archived` circles are returned.
- **`GET /circles/:id/posts`, `/activities`** — `404` if the circle is missing, `removed` or
  `hidden`. Private circle and caller not an active member →
  `403 forbidden`. Posts: `published`, non-blocked authors, newest first (author status not
  checked). Activities: `scheduled`, start ≥ now − 2 h, ascending (blocks not filtered).
- **`POST /circles/:id/join`** — `409` if the circle is not `active`; `404` if the owner is blocked
  either way; rate limit `join`. Public circle → active member (`memberCount + 1`); private →
  `pending` request. Repeating returns the current membership (`pending`, `member`, `moderator` or
  `owner`). Notifies the owner (`circle_join`).
- **`DELETE /circles/:id/join`** — leaves or withdraws a request; `400` for the owner (there is no
  ownership-transfer endpoint). Returns `none` if there was no membership. The delete is
  conditional, so concurrent leaves decrement `memberCount` once.
- **`GET /circles/:id/members`** — up to 1000; `pending` entries only for owner/moderators;
  blocked and deleted users omitted.
- **`POST /circles/:id/members/:uid/approve`** — `404` "Request not found" unless the target is
  `pending`. Activates it, `memberCount + 1`, notifies the target (`circle_join`).
- **`DELETE /circles/:id/members/:uid`** — removes an active member or declines a pending request;
  `404` if no membership; `403` for the owner. Moderators can remove other moderators. Audit
  `circle.remove_member`.
- **`PUT /circles/:id/members/:uid/role`** — target must be an active, non-owner member (`404`
  otherwise). No audit entry.
- **`PATCH /circles/:id`** — only `description` and `rules` can change (name, slug, visibility,
  interests and location cannot). Omitted fields keep their stored values. Sending neither field →
  `400` "Nothing to update".

### 3.5 Discovery and search (`modules/discover.ts`)

| Method & path | Access | Request | Response | Src |
|---|---|---|---|---|
| `GET /discover/people` | Member; caller must be discoverable and have an area | `radius, unit` | `{ items: PersonSuggestion[] }` (≤ 30), no pagination | 31 |
| `GET /search` | Member | `q, type=activities\|circles\|people` | `{ items }` (≤ 30), or `{ redirect, items: [] }` | 74 |

Notes

- **`GET /discover/people`** — `403 not_discoverable` unless `settings.discoverable`; `400`
  (`fields.location`) without an area; rate limit `people`. Radius: default 10 mi, capped at 41 km
  (`PEOPLE_MAX_RADIUS_KM`); `global` means 41 km. Returns discoverable, active users within the
  radius who share at least one interest with the caller, excluding self and blocked users, sorted
  by number of shared interests (desc) then distance (asc). Distances are measured between
  precision-5 area centres and floored at 8 km. `400` where the search area cannot be computed
  (very high latitudes).
- **`GET /search`** — rate limit `search`. If `q` (trimmed) starts with `#`, returns
  `{ redirect: "/tags/<rest of q, URI-encoded>", items: [] }` (a web-app path; the web client
  navigates to it). Otherwise only the **first word** of `q` is used, normalised (accents removed,
  lowercased, stop words dropped, ≥ 2 chars, ≤ 30 chars); a shorter token returns `{ items: [] }`.
  Matching is a **prefix** match on indexed words. Unknown `type` → `400` (checked only after the
  two early returns above).

  | `type` | Indexed words | Filter | Order | Item shape |
  |---|---|---|---|---|
  | `activities` (default) | title, venue name, category (public activities) | `scheduled`, public, start in the future, organizer not blocked | by distance from the caller's area (no area: storage order) | `ActivityView` |
  | `circles` | name, interests (all circles) | `active`, owner not blocked | as above | `CircleView` |
  | `people` | username parts, display name (active, non-private, onboarded) | `active`, onboarded, not `private`, not blocked | storage order | `UserSummary & { bio }` |

  At most 100 index entries are read per query; results are capped at 30.

### 3.6 Reports and administration (`modules/safety.ts`)

| Method & path | Access | Request | Response | Src |
|---|---|---|---|---|
| `POST /reports` | Account (suspended allowed) | report body | `201 { received: true }` or `200 { received: true, duplicate: true }` | 79 |
| `GET /admin/reports` | Admin | `cursor` | `{ items, cursor }` (50/page) | 128 |
| `POST /admin/reports/:id/resolve` | Admin | `{ action, note? }` | `{ resolved: true }` | 163 |
| `POST /admin/takedown` | Admin | `{ targetType, targetId, reason }` | `{ removed: true }` | 192 |
| `POST /admin/users/:id/status` | Admin | `{ status: "active" \| "suspended" }` | `{ status }` | 205 |

Notes

- **`POST /reports`** body (`schemas.ts:142-150`): `targetType` ∈ `user, post, comment, activity,
  circle`; `targetId` 1–80 chars; `reason` (9 ids, 2.); `details` optional multi-line ≤ 1000.
  For comments `targetId` is `"<post|activity>:<parentId>:<commentId>"` (`400` "Invalid comment
  reference" otherwise). `404` if the target does not exist; `400` for your own content; rate limit
  `report`. Visibility of the target to the reporter is not checked. One report per reporter per
  target until a moderator decides: a repeat returns `200 { duplicate: true }`. Resolving any
  report on a target clears its report references, so it can be reported again and the auto-hide
  count starts over. **Auto-hide:** when the target (not a user) has ≥ 3 distinct reporters
  (`AUTO_HIDE_THRESHOLD`) and is `published`/`scheduled`/`active`, its status becomes `hidden`
  (audit `content.auto_hide`, actor `null`).
- **`GET /admin/reports`** — open reports, oldest first. Item: `id, reason, details, targetType,
  targetId, targetStatus, preview (first 280 chars of body/title/name/displayName, or null if the
  target is gone), reporter: UserSummary, targetOwner: UserSummary | null, createdAt`.
- **`POST /admin/reports/:id/resolve`** — `action` ∈ `dismiss`, `remove_content`,
  `suspend_user`, `restore_content`; `note` optional multi-line ≤ 1000. `404` if the report does
  not exist; already resolved → `200` without changes. Effects: `remove_content` sets the target
  `removed` (posts via the same path as `DELETE /posts/:id`; comments also erase the body) and drops
  it from geo/global/circle indexes; `restore_content` applies to `hidden` targets only, which
  kept their indexes and images, and sets `scheduled` (activity), `active` (circle) or
  `published` (post/comment); a `removed` target → `409 not_restorable`; other statuses are
  left unchanged;
  `suspend_user` suspends the target's owner; `dismiss` changes nothing on the target. Only this
  report is resolved (other open reports on the same target stay open). Notifies the owner
  (`moderation`, actor `null`) for `remove_content`/`suspend_user`. Audit `report.<action>`.
- **`POST /admin/takedown`** — body: `targetType` ∈ `post, comment, activity, circle, user`;
  `targetId` 1–80 (comment format as above); `reason` 3–500 (not text-normalised). `user` →
  suspended; anything else → `removed`. Audit `admin.takedown` with the reason. The owner is not
  notified.
- **`POST /admin/users/:id/status`** — `400` for your own id; `404` if unknown or deleted. Updates
  the people-discovery index entry. Audit `user.active` / `user.suspended`.

What suspension does (as implemented): `+W` routes return `403 account_suspended`; the account's
posts and activities return `404` on direct `GET` (`domain/access.ts:54`) and are dropped from
`/feed` and `/activities/nearby`, and the account leaves people discovery and people search.
Their content is **not** filtered from, for example, `GET /users/:username`,
`/users/:username/posts|activities`, `/tags/:tag`, `/circles/nearby`,
`/circles/:id/posts|activities`, `/me/saved`, `/search?type=activities|circles`, or comment
lists.

### 3.7 Media (`modules/media.ts`)

| Method & path | Access | Request | Response | Src |
|---|---|---|---|---|
| `POST /media/avatar`, `POST /media/post` | Account +W | raw image bytes | `201 { key, url, width, height }` | 21 |

- Rate limit `upload`. The format is detected from magic bytes (JPEG, PNG, WebP); the declared
  `Content-Type` is ignored. Limits: `Content-Length` > 1,500,000 → `400` ("Images can be at most
  1.5 MB"); body > 1,600,000 bytes → `413 too_large`; decoded header dimensions > 1600 px on either
  side, empty, unreadable or truncated files → `400` with the specific message.
- Metadata is stripped before storage: JPEG keeps APP0/APP2/APP14 and image segments, drops other
  APPn (EXIF/GPS, XMP, IPTC) and COM; PNG drops `eXIf, tEXt, zTXt, iTXt, tIME`; WebP drops `EXIF`
  and `XMP ` chunks and clears their VP8X flags (`lib/images.ts`). Pixels are not re-encoded.
- `key` is `avatars/<uid>/<id>.<ext>` or `posts/<uid>/<id>.<ext>`; attach it with
  `PATCH /me { avatarKey }` or `POST /posts { imageKeys }`. Unattached uploads are never cleaned up.
- In local development only, `GET /media/<key>` (no `/v1`) serves stored files
  (`modules/media.ts:43-59`, mounted in `server.ts:31`). In AWS the code comment says CloudFront
  serves the S3 bucket; that configuration is not in this repository.

### 3.8 Endpoint count

| Module | Route handlers |
|---|---|
| users | 23 (including dev-only `POST /auth/dev/login`) |
| activities | 8 |
| posts | 13 (3 comment handlers each serve both `/posts/...` and `/activities/...`) |
| circles | 13 |
| discover | 2 |
| safety | 5 |
| media | 1 (serves `avatar` and `post`) |
| health | 2 (`/health`, `/v1/health`) |
| **Total** | **67** handlers: 65 module handlers under `/v1`, plus `GET /v1/health` and `GET /health`. Expanding the comment variants (3 × 2) and media variants (1 × 2) gives 69 distinct method + path combinations for the 65 module handlers. The local-only media file server is not counted. |

---

## 4. Known gaps

Things a client might expect that the API does not do (as of this code):

- **No messaging**: no direct messages, chats or group threads.
- **No real-time or push**: notifications are polled with `GET /notifications`, which returns only
  the newest 50 with no pagination; there is no websocket/SSE or push-token registration.
- **No editing** of posts, comments or activities (no `PATCH`); activities can only be cancelled,
  and cancellation cannot be undone. Circles allow editing only `description` and `rules`.
- **No username change**, and no ownership-transfer endpoint for circles (owners cannot leave;
  ownership moves only when the owner deletes their account).
- **No server-side sign-out or token revocation**.
- **Bounded, unpaginated lists**: followers/following (500), blocks (1000), participants (500),
  circle members (1000), my circles (200), my activities (50), circle activities (30), user
  activities (20), notifications (50), search (30), people (30).
- **Search** uses only the first word of the query, prefix matching, no ranking beyond distance,
  and does not cover posts (posts are reachable through hashtags only).
- **No threaded comments**: `parentId` is stored and echoed but replies are returned flat and not
  validated.
- **No lists of who reacted**, no public follower/following lists, no public "circles of a user".
- **No media deletion endpoint**; uploads that are never attached stay in storage.
- **No report status for reporters**, no appeal flow, no API to read the audit log or to manage
  admin roles.
- **No activity waitlist**: a full activity returns `409 activity_full`.
- **No `Retry-After`** on `429`, and no rate-limit headers.
