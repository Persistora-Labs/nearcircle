# NearCircle data model (DynamoDB single table)

Audience: engineers changing storage.

This document describes what the code in `apps/api/src` and `packages/shared/src` reads and
writes. Source references are `file:line` relative to `apps/api/src/` unless another package is
named. Everything outside the final "Scaling notes" section is a description of the code as it
is; the scaling section is analysis and is labelled as such.

Contents: [Overview](#overview) · [Entity catalogue](#entity-catalogue) ·
[Access patterns](#access-patterns) · [Search](#search) · [Geo indexing](#geo-indexing) ·
[Write paths](#write-paths) · [Deletion and retention](#deletion-and-retention) ·
[Scaling notes (analysis)](#scaling-notes-analysis)

---

## Overview

### Table and indexes

All data lives in one table, accessed only through the `Table` interface (`store/table.ts`).
Item keys are built by the helpers in `store/keys.ts`, except the duplicate-post marker
(`modules/posts.ts:60`). Some query partitions are spelled inline in handlers rather than through
`keys.ts` (for example `USER#${uid}`, `ACT#${id}`, `CIRCLE#${id}`, `TAG#${tag}`, `TOPIC#…`,
`TOK#…`, `REPORTED#…`), and comment parent keys `POST#<id>` / `ACT#<id>` are built in
`modules/posts.ts:241,245` and `modules/safety.ts:34`.

| Key | Attributes | Notes |
|---|---|---|
| Table primary key | `pk` (partition), `sk` (sort) | Strings. |
| `gsi1` | `gsi1pk`, `gsi1sk` | Fine geo partitions: `GEO4#<ACT\|POST\|CIRCLE\|PERSON>#<geohash prefix of length 4>`. |
| `gsi2` | `gsi2pk`, `gsi2sk` | Coarse geo partitions: `GEO3#<ACT\|POST\|CIRCLE>#<geohash prefix of length 3>`. |
| `gsi3` | `gsi3pk`, `gsi3sk` | Per-user lists: `USER#<uid>#<LIST>`. |
| `gsi4` | `gsi4pk`, `gsi4sk` | Global streams and queues: `GLOBAL#POST#<YYYYMMDD>`, `GLOBAL#ACT#<YYYY-MM>`, `REPORTS#OPEN`, `CIRCLES#ALL`. |
| `gsi5` | `gsi5pk`, `gsi5sk` | Per-circle lists: `CIRCLE#<id>#POSTS`, `CIRCLE#<id>#ACTS`. |

The index attribute names come from `indexKeys(index)` → `{ pk: "<index>pk", sk: "<index>sk" }`
(`store/table.ts:89`); the index names `gsi1`…`gsi5` are `INDEXES` (`store/table.ts:16`). All five
are sparse: an item is in an index only while it carries both attributes (`store/memory.ts:171-176`
mirrors this; DynamoDB GSIs behave the same way).

**Not in this repository:** the table definition itself (key schema, GSI projections, TTL setting,
capacity mode, streams, backups). The table name comes from `TABLE_NAME` (`config.ts:59`). From
the code one can infer:

- `pk`, `sk`, `gsiNpk`, `gsiNsk` are string attributes.
- Callers use full items returned by index queries (for example `geoQuery` reads `cell`, `status`,
  `organizerId`, and the results are passed to the view builders), so every GSI must project all
  attributes the callers read; in practice an `ALL` projection.
- Expiring items carry `ttl` in epoch seconds. Whether DynamoDB TTL is enabled on `ttl` cannot be
  verified here. The code re-checks `ttl` at read time where an expired item would matter
  (username claims and availability, notification listing, duplicate-post check, idempotency
  claims).

### Implementations

| | `MemoryTable` (`store/memory.ts`) | `DynamoTable` (`store/dynamo.ts`) |
|---|---|---|
| Used for | local development (`server.ts`, snapshot to `.data/db.json`, debounced 250 ms) and tests | AWS (`deps.ts:28-58`) |
| Query without `limit` | returns at most 1000 rows | DynamoDB default (1 MB page) |
| `lastKey` | only when more matching rows exist | DynamoDB `LastEvaluatedKey` (returned whenever `Limit` or the 1 MB page size is reached) |
| `sk` range `gt` + `lt` together | exact | emulated with inclusive `BETWEEN` plus an in-memory filter (`dynamo.ts:196-199,223-228`); no current caller uses both |
| Transactions | ≤ 100 ops; rejects touching one item twice | `TransactWriteItems` |
| Empty update (`set: {}`) | accepted | produces an empty `UpdateExpression`, which DynamoDB rejects |
| TTL deletion | none (expired items stay until overwritten) | depends on table configuration |

`batchGet` in `DynamoTable` de-duplicates keys and sends 100 keys per request. Unprocessed keys are
re-sent, with at most 5 requests per chunk and a sleep of `25 ms × 2^attempt` after each request
that left keys unprocessed. If keys are still unprocessed after that, it throws (`dynamo.ts:110-127`).
DynamoDB returns `BatchGetItem` results in no particular order, so any caller that needs an order
must sort afterwards.

### Identifiers and sort keys

- Ids are 26-char lowercase Crockford base32 strings in ULID layout (10 chars of millisecond
  timestamp + 16 random chars), monotonic within a millisecond per process, so lexicographic order is creation order
  (`lib/ids.ts:9-39`). Posts, comments, circles and reports use the bare id as their time-ordered
  sort key.
- Activity sort keys are `<startsAt ISO>#<activityId>` so lists sort by start time.
- Other list sort keys are `<ISO timestamp>#<id>` (follows, saves, memberships).
- Timestamps are `Date.toISOString()` strings.

```mermaid
flowchart LR
  subgraph base["Base table partitions"]
    U["USER#uid: PROFILE, PRIVATE, FOLLOWS#, BLOCK#, SAVE#, NOTIF#"]
    A["ACT#id: META, MEMBER#uid, COMMENT#id"]
    P["POST#id: META, REACT#uid, COMMENT#id"]
    C["CIRCLE#id: META, MEMBER#uid"]
    X["IDP#, USERNAME#, SLUG#, REPORT#, REPORTED#, TAG#, TOPIC#, TOK#, RL#, IDEM#, AUDIT#, DUP#"]
  end
  subgraph gsi["Indexes"]
    G1["gsi1 GEO4#TYPE#g4"]
    G2["gsi2 GEO3#TYPE#g3"]
    G3["gsi3 USER#uid#LIST"]
    G4["gsi4 GLOBAL# / REPORTS#OPEN / CIRCLES#ALL"]
    G5["gsi5 CIRCLE#id#POSTS / ACTS"]
  end
  A --> G1 & G2 & G3 & G4 & G5
  P --> G1 & G2 & G3 & G4 & G5
  C --> G1 & G2 & G3 & G4
  U --> G1 & G3
  X --> G4
```

(Arrows mean "some item in this partition family writes an entry into this index"; see the
entity catalogue for which item and when. `X → gsi4` is the open-reports queue.)

---

## Entity catalogue

25 item types are written. "Type" is the value of the item's `type` attribute (three item kinds
have none).

### Keys, indexes and TTL

| # | Entity | Type | `pk` | `sk` | Index entries (pk → sk) | TTL | Written by |
|---|---|---|---|---|---|---|---|
| 1 | User profile | `user` | `USER#<uid>` | `PROFILE` | gsi1 `GEO4#PERSON#<cell[0:4]>` → `<cell[0:5]>#<uid>` only while discoverable, onboarded, active and located (`domain/indexing.ts:23-31`); gsi3 `PURGES#PENDING` → `<purgeRequestedAt>#<uid>` only between the deletion tombstone and the end of the purge | – | `POST /session`, onboarding, `PATCH /me`, location, settings, follow counters, admin status, purge (tombstone) |
| 2 | Private account data | `private` | `USER#<uid>` | `PRIVATE` | – | – | `POST /session`, onboarding |
| 3 | Identity mapping | `identity` | `IDP#<provider>#<subject>` | `IDP` | – | – | `POST /session` |
| 4 | Username reservation / hold | `username` | `USERNAME#<lowercase name>` | `USERNAME` | – | only the post-deletion hold: now + 30 d | onboarding; purge |
| 5 | Follow edge | `follow` | `USER#<follower>` | `FOLLOWS#<followee>` | gsi3 `USER#<followee>#FOLLOWERS` → `<createdAt>#<follower>` | – | `POST /users/:id/follow` |
| 6 | Block edge | `block` | `USER#<blocker>` | `BLOCK#<blocked>` | gsi3 `USER#<blocked>#BLOCKEDBY` → `<blocker>` | – | `POST /users/:id/block` |
| 7 | Saved post | `save` | `USER#<uid>` | `SAVE#<postId>` | gsi3 `USER#<uid>#SAVED` → `<savedAt>#<postId>` | – | `PUT /posts/:id/save` |
| 8 | Notification | `notification` | `USER#<recipient>` | `NOTIF#<id>` | – | now + 90 d | `notify()` (`domain/indexing.ts:70-87`) |
| 9 | Activity | `activity` | `ACT#<id>` | `META` | gsi1 `GEO4#ACT#<cell[0:4]>`, gsi2 `GEO3#ACT#<cell[0:3]>`, gsi4 `GLOBAL#ACT#<startsAt YYYY-MM>` (public only) → `<startsAt>#<id>`; gsi3 `USER#<organizer>#ORGANIZED` → `<startsAt>#<id>`; gsi5 `CIRCLE#<circleId>#ACTS` → `<startsAt>#<id>` (if in a circle) | – | `POST /activities` |
| 10 | Participant | `participant` | `ACT#<activityId>` | `MEMBER#<uid>` | gsi3 `USER#<uid>#JOINED` → `<startsAt>#<activityId>` | – | `POST /activities` (organizer), join |
| 11 | Post | `post` | `POST#<id>` | `META` | gsi1 `GEO4#POST#<cell[0:4]>`, gsi2 `GEO3#POST#<cell[0:3]>` → `<id>` (public posts with a cell); gsi3 `USER#<author>#POSTS` → `<id>`; gsi4 `GLOBAL#POST#<createdAt YYYYMMDD>` → `<id>` (posts not in a circle); gsi5 `CIRCLE#<circleId>#POSTS` → `<id>` (circle posts) | – | `POST /posts` |
| 12 | Reaction | `reaction` | `POST#<postId>` | `REACT#<uid>` | gsi3 `USER#<uid>#REACTIONS` → `<postId>` | – | `PUT /posts/:id/reaction` |
| 13 | Comment | `comment` | `POST#<postId>` or `ACT#<activityId>` | `COMMENT#<id>` | gsi3 `USER#<author>#COMMENTS` → `<id>` | – | `POST /{posts,activities}/:id/comments` |
| 14 | Circle | `circle` | `CIRCLE#<id>` | `META` | gsi1 `GEO4#CIRCLE#<cell[0:4]>`, gsi2 `GEO3#CIRCLE#<cell[0:3]>` → `<id>` (if located); gsi4 `CIRCLES#ALL` → `<id>` (all circles) | – | `POST /circles` |
| 15 | Circle slug | `slug` | `SLUG#<slug>` | `SLUG` | – | – | `POST /circles` |
| 16 | Circle membership | `circle_member` | `CIRCLE#<circleId>` | `MEMBER#<uid>` | gsi3 `USER#<uid>#CIRCLES` (active) or `USER#<uid>#CIRCLE_REQUESTS` (pending) → `<joinedAt>#<circleId>` | – | `POST /circles` (owner), join, approve, role |
| 17 | Report | `report` | `REPORT#<id>` | `META` | gsi4 `REPORTS#OPEN` → `<id>` while open | – | `POST /reports`; resolve |
| 18 | Report reference | `report_ref` | `REPORTED#<targetType>#<targetId>` | `BY#<reporterUid>` | – | – | `POST /reports` |
| 19 | Hashtag reference | `tag_ref` | `TAG#<tag>` | `<postId>` | – | – | `POST /posts` (public posts) |
| 20 | Interest reference | `topic_ref` | `TOPIC#<interest>#<YYYYMM>` | `<postId>` | – | – | `POST /posts` (public posts) |
| 21 | Search token | `token` | `TOK#<ACT\|CIRCLE\|USER>#<first 2 chars of token>` | `<token>#<id>` | – | – | see [Search](#search) |
| 22 | Rate-limit counter | (none) | `RL#<limit name>#<subject>` | `<window number>` | – | end of window + 300 s | `rateLimit()` (`lib/guards.ts:31-40`) |
| 23 | Idempotency record | (none) | `IDEM#<uid>#<key>` | `IDEM` | – | claim + 24 h | `idempotent()` (`lib/guards.ts:53-82`) |
| 24 | Audit event | `audit` | `AUDIT#<YYYYMMDD>` | `<id>` | – | now + 400 d | `audit()` (`lib/guards.ts:98-113`) |
| 25 | Duplicate-post marker | (none) | `DUP#<uid>` | `<bodyHash>` | – | now + 1 h | `POST /posts` (bodies ≥ 20 chars) |

### Attributes

Types for items 1, 2, 9, 11, 13, 14, 16, 17 are declared in `domain/model.ts`; the rest are only
visible at their write site.

| Entity | Attributes (beyond keys) |
|---|---|
| User profile | `id, username ('' until onboarding), displayName, bio, avatarKey, interests[], areaLabel, cell (precision 6, private), status (active\|suspended\|deleted), role (user\|admin), onboarded, settings {discoverable, profileVisibility, distanceUnit, showArea, allowFollows}, followerCount, followingCount, createdAt, notificationsReadAt?, tokens[]` (the search tokens currently indexed), `locationUpdatedAt?` (set by `PUT /me/location`, `modules/users.ts:220`), `deletedAt?` (tombstone) |
| Private | `uid, provider, subject, email?` (dev identities only), `ageVerified, termsAcceptedAt?, termsVersion?` (`"2026-12-draft"`), `referredBy?, ageBlockedAt?` (`modules/users.ts:99-108,137-173`). The birth date is not stored. |
| Identity | `uid` |
| Username | claim: `uid, createdAt`; hold: `uid: null, releasedAt, ttl` |
| Follow | `follower, followee, createdAt` |
| Block | `blocker, blocked, createdAt` |
| Save | `postId, savedAt` |
| Notification | `kind, actorId (null for moderation), text, link, createdAt, ttl` |
| Activity | `id, title, description, category, interests[], startsAt, endsAt, venueName, areaLabel, cell (precision 6), approxLocation?, maxParticipants, participantCount, commentCount, status (scheduled\|cancelled\|removed\|hidden), organizerId, circleId, visibility (public\|circle), createdAt, tokens[]` (empty for circle-only activities) |
| Participant | `activityId, uid, role (organizer\|participant), joinedAt` |
| Post | `id, authorId, body, bodyHash, hashtags[], interests[], imageKeys[], cell (precision 5, the circle's cell, or null), areaLabel, circleId, visibility (public\|circle), status (published\|hidden\|removed), reactionTotal, rc_<like\|love\|haha\|wow\|cheer>` (created on first use by ADD), `commentCount, createdAt` |
| Reaction | `reaction, createdAt` |
| Comment | `id, parentType (post\|activity), parentId, authorId, body, replyTo, status (published\|hidden\|removed), createdAt` |
| Circle | `id, slug, name, description, visibility (public\|private), interests[], rules[], cell (precision 5 or null), areaLabel, memberCount, ownerId, status (active\|archived\|removed\|hidden), createdAt, tokens[]` |
| Slug | `circleId` |
| Membership | `circleId, uid, role (owner\|moderator\|member), status (active\|pending), joinedAt` |
| Report | `id, reporterId, targetType, targetId, targetOwnerId, reason, details, status (open\|resolved), createdAt`; on resolution `resolution, resolvedBy, resolvedAt, note` |
| Report reference | `reportId, createdAt` |
| Tag / topic reference | `postId` |
| Search token | `ref` (entity id), `token` |
| Rate-limit counter | `count` (atomic ADD), `ttl` |
| Idempotency | `state (pending\|done), response?` (the full JSON response body), `ttl` |
| Audit | `at, actor (uid or null), action, targetType?, targetId?, ipHash?` (first 16 chars of base64url SHA-256 of `<IP_HASH_SALT>:<ip>`), `meta?, ttl` |
| Duplicate marker | `ttl` only |

Audit `action` values written by the code: `account.create`, `account.export`, `account.delete`,
`user.block`, `post.remove` (removal by someone other than the author), `circle.remove_member`,
`content.auto_hide`, `report.dismiss`, `report.remove_content`, `report.suspend_user`,
`report.restore_content`, `admin.takedown`, `user.active`, `user.suspended`. The audit partition
has no index; the code never reads it.

---

## Access patterns

Every read the code performs. "Get"/"BatchGet" are point reads. Limits are per storage call.
`queryAll` (`domain/accounts.ts:7-16`) pages with `limit: 200` until there is no `lastKey` or at
least `max` items were collected (default 10,000; the check happens after each page, so up to
`max + 199` items can be returned).

### Point reads

| Item | Key | Used by |
|---|---|---|
| User profile | `USER#<uid>` / `PROFILE` | auth middleware on **every** authenticated request (`http/middleware.ts:36,43`); most handlers; `loadUsers` BatchGet for authors/organizers/actors in every list |
| Identity | `IDP#<provider>#<subject>` / `IDP` | auth middleware when the per-instance cache (10 min, cleared above 5000 entries) misses |
| Username | `USERNAME#<name>` / `USERNAME` | `GET /users/:username[...]`, `GET /usernames/:name/available`, `POST /session` (`ref`) |
| Private | `USER#<uid>` / `PRIVATE` | onboarding, export, purge |
| Activity / post / circle | `<ACT\|POST\|CIRCLE>#<id>` / `META` | detail routes, access checks (`domain/access.ts`); BatchGet in `/me/activities`, `/me/saved`, `/tags`, `/feed?type=interest`, `/search`, `/me/circles`, `loadCircles` |
| Slug | `SLUG#<slug>` / `SLUG` | `GET /circles/:slug` |
| Membership | `CIRCLE#<id>` / `MEMBER#<uid>` | `activeMembership` (circle-only content, creating in a circle, moderator checks); BatchGet in `circleViews` |
| Participant | `ACT#<id>` / `MEMBER#<uid>` | BatchGet in `activityViews` (`joined`); join conflict handling |
| Reaction | `POST#<id>` / `REACT#<uid>` | reaction routes; BatchGet in `postViews` (`myReaction`) |
| Save | `USER#<uid>` / `SAVE#<postId>` | BatchGet in `postViews` (`saved`) |
| Follow | `USER#<viewer>` / `FOLLOWS#<target>` | `GET /users/:username` (`isFollowing`) |
| Comment | `<parent pk>` / `COMMENT#<id>` | comment delete; report target resolution |
| Report | `REPORT#<id>` / `META` | resolve |
| Duplicate marker | `DUP#<uid>` / `<bodyHash>` | `POST /posts` |
| Idempotency | `IDEM#<uid>#<key>` / `IDEM` | on a failed claim |

### Queries

| # | Partition | Index | Key condition / order / limit | Used by |
|---|---|---|---|---|
| Q1 | `USER#<uid>` | table | `sk` begins_with `BLOCK#`, limit 1000 | `loadBlockSet` — nearly every read path (`domain/views.ts:63-73`); `GET /me/blocks` (queryAll ≤ 1000) |
| Q2 | `USER#<uid>#BLOCKEDBY` | gsi3 | limit 1000 | `loadBlockSet`; purge |
| Q3 | `USER#<uid>` | table | `sk` begins_with `FOLLOWS#` (queryAll ≤ 500 / ≤ 300 / ≤ 10,000) | `GET /me/following`; `/feed?type=following`; purge |
| Q4 | `USER#<uid>` | table | `sk` begins_with `NOTIF#`, descending, limit 50 | `GET /notifications` |
| Q5 | `USER#<uid>` | table | whole partition (queryAll ≤ 10,000) | export; purge |
| Q6 | `USER#<uid>#POSTS` | gsi3 | descending, `sk < cursor`, limit 20 | `GET /users/:username/posts` |
| Q6b | `USER#<uid>#POSTS` (caller + each followee) | gsi3 | descending, `sk < cursor`, limit = page size; up to 10 queries in flight | `/feed?type=following` |
| Q7 | `USER#<uid>#ORGANIZED` | gsi3 | `sk ≥ now − 2 h`, ascending, limit 20 | `GET /users/:username/activities` |
| Q8 | `USER#<uid>#JOINED` | gsi3 | upcoming: `sk ≥ now − 3 h` ascending; past: `sk < now − 3 h` descending; limit 50 | `GET /me/activities` |
| Q9 | `USER#<uid>#CIRCLES` | gsi3 | queryAll ≤ 200 | `GET /me/circles` |
| Q10 | `USER#<uid>#FOLLOWERS` | gsi3 | queryAll ≤ 500 | `GET /me/followers` |
| Q11 | `USER#<uid>#SAVED` | gsi3 | descending, `sk < cursor`, limit 20 | `GET /me/saved` |
| Q12 | `USER#<uid>#{POSTS,COMMENTS,ORGANIZED,JOINED,CIRCLES,CIRCLE_REQUESTS,FOLLOWERS,REACTIONS}` | gsi3 | queryAll ≤ 10,000 each | export (all but `CIRCLE_REQUESTS`); purge (all) |
| Q13 | `ACT#<id>` | table | `sk` begins_with `MEMBER#`, limit 500 | participants list; cancel (notifications) |
| Q14 | `CIRCLE#<id>` | table | `sk` begins_with `MEMBER#` (queryAll ≤ 1000 / ≤ 10,000) | `GET /circles/:id/members`; purge (owner successor) |
| Q15 | `POST#<id>` or `ACT#<id>` | table | first page `sk` begins_with `COMMENT#`; next pages `sk BETWEEN COMMENT#<cursor> AND COMMENT#￿` (cursor row dropped); ascending; limit 50 | comment lists |
| Q16 | `GEO4#<ACT\|POST\|CIRCLE>#<g4>` × ≤ 32 | gsi1 | range from cursor/floor; ascending (activities) or descending; limit `min(100, 2 × page size)` | `/activities/nearby`, `/feed?type=nearby\|trending`, `/circles/nearby` (radius ≤ 45 km) |
| Q17 | `GEO3#<ACT\|POST\|CIRCLE>#<g3>` × ≤ 32 | gsi2 | as Q16 | same, larger radii |
| Q18 | `GEO4#PERSON#<g4>` × ≤ 32 | gsi1 | no range, limit 200, no pagination | `GET /discover/people` |
| Q19 | `GLOBAL#POST#<YYYYMMDD>` (today back to today − 14) | gsi4 | descending, `sk < after`, limit 2 × page size (400 for trending) | `/feed?type=global`; `/feed?type=trending` without an origin |
| Q20 | `GLOBAL#ACT#<YYYY-MM>` (month of now − 2 h up to month of now + 180 d) | gsi4 | ascending, `sk > after` (first month: `> now − 2 h`), limit 2 × page size | `/activities/nearby?radius=global` |
| Q21 | `CIRCLES#ALL` | gsi4 | descending, `sk < cursor`, limit 2 × page size | `/circles/nearby?radius=global` |
| Q22 | `REPORTS#OPEN` | gsi4 | ascending, `sk > cursor`, limit 50 | `GET /admin/reports` |
| Q23 | `CIRCLE#<id>#POSTS` | gsi5 | descending, `sk < cursor`, limit 20 | `GET /circles/:id/posts` |
| Q24 | `CIRCLE#<id>#ACTS` | gsi5 | `sk ≥ now − 2 h`, ascending, limit 30 | `GET /circles/:id/activities` |
| Q25 | `TAG#<tag>` | table | descending, `sk < cursor`, limit 20 | `GET /tags/:tag` |
| Q26 | `TOPIC#<interest>#<YYYYMM>` for the current month and the month of now − 31 d, per interest (≤ 5 interests) | table | descending, `sk < cursor`, limit = page size; up to 10 in flight | `/feed?type=interest` |
| Q27 | `TOK#<type>#<first 2 chars>` | table | `sk` begins_with `<token>`, limit 100 | `GET /search` |
| Q28 | `REPORTED#<type>#<id>` | table | limit 4 (`AUTO_HIDE_THRESHOLD + 1`) | `POST /reports` (auto-hide count) |

Rate-limit counters are read through the `UpdateItem` that increments them (`ReturnValues:
ALL_NEW`), not through a separate read.

No code path performs a `Scan` (the `Table` interface has no scan, `store/table.ts:6`).

---

## Search

Search is a token-prefix index stored as separate items (entity 21), queried by `GET /search`
(`modules/discover.ts:74-109`).

| Aspect | Behaviour | Source |
|---|---|---|
| Tokenizer | `searchTokens(...parts)`: NFKD, strip combining marks, lowercase, split on anything that is not a letter or digit; keep words of ≥ 2 chars that are not stop words, truncated to 30 chars; at most 12 tokens per entity. | `packages/shared/src/text.ts:61-76` |
| Activity tokens | `searchTokens(title, venueName, category)`; written only for public activities (stored `tokens` is `[]` otherwise). | `modules/activities.ts:51,74,95` |
| Circle tokens | `searchTokens(name, ...interests)`; written for every circle, public or private. | `modules/circles.ts:44,85` |
| User tokens | `searchTokens(username, displayName)` if the user is active, has a username and `profileVisibility !== "private"`, else none. | `domain/indexing.ts:56-59` |
| Item | `pk = TOK#<TYPE>#<token[0:2]>`, `sk = <token>#<id>`, attributes `type: "token", ref, token`. | `store/keys.ts:48`, `domain/indexing.ts:35-37` |
| Query | `normalizeQuery(q)` = the first token of `q`; `begins_with(sk, token)` in partition `TOK#<TYPE>#<token[0:2]>`, limit 100; de-duplicate `ref`s; BatchGet entities; filter; sort by distance (activities, circles); take 30. | `text.ts:78-80`, `discover.ts:80-108` |

Token maintenance:

| Event | Token change | Atomic with the entity write? |
|---|---|---|
| Onboarding | put USER tokens | yes (same transaction, `modules/users.ts:160-175`) |
| `PATCH /me`, `PUT /me/settings` | `tokenDiff(before, after)`: delete removed, put added | no: `writeAll` first, then the user update (`users.ts:203-206,242-246`) |
| `POST /activities` | put ACT tokens | yes |
| `POST /activities/:id/cancel` | delete ACT tokens | in the same `writeAll` chunk as the status update (`activities.ts:263-269`) |
| `POST /circles` | put CIRCLE tokens | yes |
| Account purge | delete USER tokens; delete CIRCLE tokens of owned circles archived for lack of a successor | `writeAll` |
| Account purge, organized activities | **not deleted** (status set to `cancelled` only, `domain/accounts.ts:55-62`) | – |
| Moderation remove / hide, admin suspension | **not deleted** | – |

Stale tokens are harmless for correctness because `/search` filters on the entity's current
status and visibility, but they remain as orphan items.

---

## Geo indexing

### Constants

| Constant | Value | Defined in | Role |
|---|---|---|---|
| `CONTENT_CELL_PRECISION` | 6 (~1.2 km × 0.6 km) | `packages/shared/src/geo.ts:27` | The only precision the API accepts as input (`cellSchema`); stored for users (private) and activities |
| `PEOPLE_CELL_PRECISION` | 5 (~4.9 km × 4.9 km) | `geo.ts:29` | Stored for posts and circles; people-index sort key; default activity area |
| `FINE_INDEX_PRECISION` | 4 (~39 km × 19.5 km at the equator) | `geo.ts:31` | `gsi1` partition (`GEO4#…`) |
| `COARSE_INDEX_PRECISION` | 3 (~156 km × 156 km at the equator) | `geo.ts:32` | `gsi2` partition (`GEO3#…`) |
| `MAX_RADIUS_KM` | 161 (100 mi) | `geo.ts:204` | Radius clamp (`http/params.ts:14`) |
| fine/coarse threshold | radius ≤ 45 km → precision 4, else 3 | `geo.ts:211-213` | `indexPrecisionForRadius` |
| `maxCells` for content queries | 32 | `geo.ts:220,223` | `planRadiusQuery` |
| `AREA_FLOOR_KM` | 8 | `domain/views.ts:22` | Distance floor for posts, circles, `approxLocation` activities |
| `PEOPLE_MAX_RADIUS_KM` | 41 | `modules/discover.ts:19` | People-discovery radius cap |
| `PEOPLE_MIN_DISTANCE_KM` | 8 | `modules/discover.ts:20` | People-discovery distance floor |
| `MI_BUCKETS` | `[1, 3, 5, 10, 25, 50, 100]` | `geo.ts:227` | Distance labels (mi) |
| `KM_BUCKETS` | `[2, 5, 10, 15, 25, 50, 100, 150]` | `geo.ts:228` | Distance labels (km) |
| `KM_PER_MILE` | 1.609344 | `geo.ts:12` | `toKm`. Note: default radii in km mode use `fallbackMi × 1.6` instead (`http/params.ts:12`). |
| `EARTH_RADIUS_KM` | 6371.0088 | `geo.ts:11` | Haversine |

Geohash prefixes nest, so every coarser key is derived by truncation (`cell.slice(0, n)`):
`geoPk.fine` uses `cell[0:4]`, `geoPk.coarse` uses `cell[0:3]` (`store/keys.ts:55-58`).

### Where each entity is placed

| Entity | Stored `cell` | gsi1 | gsi2 | Source |
|---|---|---|---|---|
| User | client-supplied precision-6 cell (private; never in views, returned only in the owner's `GET /me/export`) | `GEO4#PERSON#<cell[0:4]>`, sk `<cell[0:5]>#<uid>` — only discoverable + onboarded + active | – | `modules/users.ts:150,218`, `domain/indexing.ts:23-31` |
| Activity (`location` given) | client-supplied precision-6 cell | `GEO4#ACT#<cell[0:4]>` if public | `GEO3#ACT#<cell[0:3]>` if public | `modules/activities.ts:36,75` |
| Activity (`location` omitted) | `snapToCell(cellCenter(user.cell[0:5]), 6)` — the precision-6 cell at the centre of the organizer's precision-5 area; `approxLocation: true`; `400` if the organizer has no cell or area label | as above | as above | `activities.ts:38-44` |
| Post | in a circle: the circle's cell (may be null); else `user.cell[0:5]` if `shareLocation` and the author has a cell; else null | `GEO4#POST#…` if public and located | `GEO3#POST#…` if public and located | `modules/posts.ts:76-80,102` |
| Circle | `location.cell[0:5]` (explicit location or the creator's area), or null for a global circle | `GEO4#CIRCLE#…` if located | `GEO3#CIRCLE#…` if located | `modules/circles.ts:32-43,65` |

### Location snapping: client vs server

| Where | What happens | Source |
|---|---|---|
| Web client | Browser geolocation with `enableHighAccuracy: false` is snapped to a precision-6 cell inside `locateApproximately()`; only `{cell, areaLabel}` leaves the function. City choices are snapped the same way. | `apps/web/src/lib/location.ts:10-36` |
| API input | Only a precision-6 geohash is accepted (`cellSchema`); raw coordinates are not accepted anywhere. | `packages/shared/src/schemas.ts:25-27` |
| Server: `place` origin | Public city centre snapped to precision 6. | `domain/access.ts:70-75` |
| Server: coarsening | Posts and circles truncate to precision 5; default activity location uses the centre of the organizer's precision-5 area; people index sort key uses precision 5; people discovery measures between precision-5 centres. | see table above, `modules/discover.ts:41,54` |

### Radius queries (content)

`geoQuery` (`domain/geoquery.ts:28-89`):

```mermaid
flowchart TD
  A["origin cell (precision 6) + radiusKm"] --> B{"radius <= 45 km?"}
  B -->|yes| C["coverCircle at precision 4, maxCells 32"]
  B -->|no| D["coverCircle at precision 3, maxCells 32"]
  C -->|too many cells| D
  D -->|too many cells| E["400: not available this close to the poles"]
  C --> F["one Query per cell on gsi1, pk GEO4#TYPE#cell"]
  D --> G["one Query per cell on gsi2, pk GEO3#TYPE#cell"]
  F --> H["merge all rows by sort key"]
  G --> H
  H --> I["cut at the horizon: earliest last-row of any partition that returned a full page"]
  I --> J["drop rows whose cell centre is farther than radiusKm, then apply the caller's accept filter"]
  J --> K["return pageSize rows; next = sort key of the last row, or the horizon"]
```

1. `planRadiusQuery` picks the precision and lists the cells whose rectangles intersect the circle
   around the origin's cell centre (`coverCircle`, `geo.ts:168-199`). `coverCircle` throws if a
   pre-estimate exceeds `maxCells × 4` grid steps or the final set exceeds `maxCells`; a failure at
   precision 4 retries at precision 3, a failure at 3 becomes `400`.
2. One query per cell (up to 32 in parallel), each with `limit = min(100, 2 × pageSize)` and the
   same range: ascending `sk > cursor` or `sk ≥ floor` (activities: floor = now − 2 h), descending
   `sk < cursor` (posts, circles).
3. Horizon rule: if a partition returned exactly `limit` rows it may hold more, so rows beyond its
   last sort key are not emitted on this page. The next page resumes from the horizon. A partition
   that returned fewer rows is treated as exhausted (its `lastKey` is not consulted).
4. Exact filter: haversine distance between the origin cell centre and the item's cell centre must
   be ≤ `radiusKm`; then the endpoint's `accept` predicate (status, blocks, category, ...).
5. The cursor value is a sort key: `<startsAt>#<id>` for activities, `<id>` for posts and circles.

People discovery (`modules/discover.ts:31-71`) uses a separate, simpler fan-out:
`coverCircle(centre of viewer's precision-5 cell, km, 4, 32)` with `km ≤ 41`, one gsi1 query per
cell with `limit 200`, no range, no horizon and no pagination; candidates are BatchGet, filtered
(active, discoverable, located, shared interest, distance ≤ km), sorted and cut to 30. A
`coverCircle` failure here is not caught (it would surface as a 500).

### Distance labels

`distanceLabel(viewer, cell, floorKm)` = `distanceBucket(max(haversine(centre(viewer.cell),
centre(cell)), floorKm), viewer.settings.distanceUnit)` (`domain/views.ts:87-91`). The label is
the first bucket ≥ the value (`"Within 5 mi"`), or `"100+ mi"` / `"150+ km"` beyond the last.

| Content | Floor | Effect |
|---|---|---|
| Activity with an explicit `location` | 0 | true bucket, can read "Within 1 mi" / "Within 2 km" |
| Activity with `approxLocation` | `AREA_FLOOR_KM` (8) | never closer than "Within 5 mi" / "Within 10 km" |
| Post, circle | `AREA_FLOOR_KM` (8) | same |
| Person (discovery) | `PEOPLE_MIN_DISTANCE_KM` (8) | same |
| Viewer without a cell, or content without a cell | – | `null` |

---

## Write paths

### Transactions (`TransactWriteItems`)

| Operation | Items | Conditions | Source |
|---|---|---|---|
| Create account (`POST /session`) | put identity, put user, put private | identity and user `attribute_not_exists(pk)` | `modules/users.ts:110-114` |
| Onboarding | put username claim, update user, update private, put ≤ 12 USER tokens | username: not exists **or** `ttl < now`; user: `onboarded = false` | `users.ts:160-175` |
| Follow | put follow, ADD `followingCount +1`, ADD `followerCount +1` | follow not exists | `users.ts:333-348` |
| Unfollow; block (once per direction) | delete follow, ADD −1, ADD −1 | follow exists | `users.ts:365-369,413-417` |
| Create activity | put activity, put organizer participant, put ≤ 12 ACT tokens | activity not exists | `modules/activities.ts:81-96` |
| Join activity | put participant, ADD `participantCount +1` | participant not exists; activity `status = scheduled AND participantCount < maxParticipants AND startsAt > now` | `activities.ts:200-225` |
| Leave activity | delete participant, ADD −1 | participant exists | `activities.ts:248-251` |
| Create post | put post, put ≤ 10 `tag_ref`, put ≤ 3 `topic_ref` | post not exists | `modules/posts.ts:107-112` |
| First reaction | put reaction, ADD `rc_<type> +1`, `reactionTotal +1` | reaction not exists | `posts.ts:166-169` |
| Change reaction | put reaction, ADD `rc_<old> −1`, `rc_<new> +1` | stored `reaction = old` | `posts.ts:161-164` |
| Remove reaction | delete reaction, ADD `rc_<old> −1`, `reactionTotal −1` | stored `reaction = old` | `posts.ts:185-188` |
| Create comment | put comment, ADD parent `commentCount +1` | comment not exists; parent exists | `posts.ts:296-303` |
| Create circle | put slug, put circle, put owner membership, put ≤ 12 CIRCLE tokens | slug and circle not exist (retried with new slugs up to 6 times) | `modules/circles.ts:70-86` |
| Join circle | put membership, ADD `memberCount +1` if active | membership not exists | `circles.ts:203-218` |
| Leave circle; remove member | delete membership, ADD `memberCount −1` if it was active | **none** | `circles.ts:239-242,294-297` |
| Approve request | update membership to active (moves gsi3 list), ADD `memberCount +1` | membership `status = pending` | `circles.ts:275-282` |
| Create report | put report_ref, put report | report_ref not exists | `modules/safety.ts:88-110` |
| Purge steps | per joined activity, per membership, per follow edge, per reaction, owner hand-over | hand-over conditional on the circle's `ownerId`; follower/followee counter updates require the user item to exist, and only that condition failure falls back to deleting the edge alone | `domain/accounts.ts` |

### Other conditional writes

| Write | Condition | Source |
|---|---|---|
| Idempotency claim (put `pending`) | `attribute_not_exists(pk) OR ttl < now` | `lib/guards.ts:64-67` |

All other single-item writes are unconditional, including the block put, saves, location and
settings updates, moderation status changes and the rate-limit ADD. An unconditional `UpdateItem`
creates the item if it does not exist (DynamoDB upsert semantics, mirrored by
`store/memory.ts:68-75`).

### Counters (atomic `ADD`)

| Attribute | Item | Incremented by | Decremented by | Notes |
|---|---|---|---|---|
| `followerCount`, `followingCount` | user | follow | unfollow, block, purge | in the same transaction as the edge |
| `participantCount` | activity | create (initial 1), join | leave, purge | join bounded by `maxParticipants` via condition |
| `commentCount` | activity, post | comment create | comment delete | delete is conditional on the comment not already being removed |
| `reactionTotal`, `rc_<type>` | post | first reaction / change | remove, change, purge | |
| `memberCount` | circle | create (initial 1), join (public), approve | leave, remove member, purge | leave/remove delete the membership conditionally, so concurrent requests decrement once |
| `count` | rate-limit item | every limited request | never | window-scoped key |

### Multi-chunk writes (`writeAll`) and other non-atomic sequences

`writeAll(ops)` (`domain/indexing.ts:62-64`) sends the operations in chunks of 25, each chunk as
one transaction. Chunks are independent: if chunk *n* fails, chunks before it are committed and
later ones are not attempted; the error propagates to the request.

| Caller | Ops | What can be left inconsistent |
|---|---|---|
| `PATCH /me`, `PUT /me/settings` | token diff (≤ 12 deletes + ≤ 12 puts, so always one chunk), **then** a separate user update | If the user update fails after the token chunk committed, `TOK#USER` items reflect the new tokens while `user.tokens` still lists the old ones. The next diff starts from the stale list: tokens added in the failed attempt and not wanted later are never deleted (search still finds the user by them), and tokens deleted in the failed attempt that are still wanted are never re-put (search no longer finds the user by them). |
| `POST /activities/:id/cancel` | status update + ≤ 12 token deletes (one chunk), then one notification per participant | Notifications are sent one by one after the commit; a failure mid-loop leaves some participants un-notified and returns 500 although the activity is cancelled. |
| Purge (`domain/accounts.ts`) | posts, comments, organized activities (one update per item), owned-circle archive, final deletes | See [account deletion](#account-deletion). |

Other sequences that are not atomic:

| Operation | Sequence | Partial-failure outcome |
|---|---|---|
| `POST /users/:id/block` | put block → unfollow tx (a→b) → unfollow tx (b→a) → audit | Block stored but follow edges not severed, or no audit entry. |
| `POST /posts` | post tx → put duplicate marker | Post exists without its duplicate marker (no spam brake for that text). |
| `POST /reports` | report tx → count reporters → set `hidden` → audit | Report stored without the auto-hide. |
| `DELETE /posts/:id`, moderation removal of posts | status/index update → delete images | Images may survive (errors are swallowed). |
| `POST /admin/reports/:id/resolve` | target change → report update → notification → audit | Target changed while the report stays open (a retry re-applies the action). |
| Any write followed by `notify()` (follow, join, comment, reaction, circle join/approve) | write → notification put | The action succeeds but the request returns 500 and no notification is stored. |
| `idempotent()` | claim → run → put `done` | If storing `done` fails, the claim is deleted and the request fails although `run()` committed, so a retry creates a second entity. |

---

## Deletion and retention

### TTLs

| Item | `ttl` | Read-time check |
|---|---|---|
| Notification | created + 90 days | `GET /notifications` drops items with `ttl ≤ now` (`users.ts:451`) |
| Audit event | created + 400 days | never read |
| Username hold | released + 30 days | claim condition and availability check treat `ttl < now` as free (`users.ts:163,190`); referral ignores any username item with a numeric `ttl` (`users.ts:78`) |
| Rate-limit counter | `(window + 1) × windowSec + 300` | not needed (the window is part of the key) |
| Idempotency record | claim + 24 h (also on the `done` record) | claim condition treats `ttl < now` as free |
| Duplicate-post marker | created + 1 hour | `ttl > now` required to block (`posts.ts:63`) |

No other item has a TTL.

### Account deletion

Two steps (`domain/accounts.ts`, `domain/purge-queue.ts`, `modules/users.ts` `DELETE /me`):

1. **Tombstone, in the request.** After the `account.delete` audit event, `tombstoneAccount` makes
   one conditional update of the profile (`status` must still be what was read): `status:
   deleted`, `purgeRequestedAt`, gsi3 `PURGES#PENDING` → `<requestedAt>#<uid>`, and the people
   index (gsi1) removed. From this write on, the auth middleware resolves the identity to no
   account (its per-instance identity cache re-reads the profile on every hit, so it cannot
   resurrect it), every content list drops the account's content (`withVisibleOwners`), single
   items 404 (`assertAudience`), profiles 404, and admins cannot reinstate it (`setUserStatus` is
   conditional on `status <> deleted`). `POST /session` with the same identity answers `409
   deletion_pending` until the purge removes the identity mapping.
2. **Purge, from the queue.** `deps.purgeQueue.enqueue(uid)` sends `{"type":"account.purge","uid"}`
   to SQS in AWS (`PURGE_QUEUE_URL`), or runs the purge in-process locally, in tests, and in AWS
   before the queue exists. If sending fails, the tombstone is undone (conditional on the same
   `purgeRequestedAt`) and the request returns `503`; nothing was purged. The API function
   consumes the queue through its `live` alias (batch size 1, at most 2 concurrent, partial batch
   failures); a failed attempt is retried after the visibility timeout, and after 10 attempts the
   message moves to the dead-letter queue, which is alarmed.

`purgeAccount` refuses accounts without a tombstone (`not-requested`) and returns
`already-purged` once the final write has happened, so redelivered messages are harmless. Every
step is idempotent and leaves nothing a later step needs, so re-running it after a failure at any
point completes the purge (`apps/api/test/purge.test.ts` injects a failure at every side effect
in turn):

| Step | Action | Why it is safe to repeat |
|---|---|---|
| 1 | Posts (gsi3 `POSTS`): delete their images, then `status: removed`, `body: ''`, `hashtags: []`, `imageKeys: []`, remove all gsi1–gsi5 attributes | Images go before the keys are cleared; stripped posts leave the list |
| 2 | Comments (gsi3 `COMMENTS`): `status: removed`, `body: ''`, remove gsi3 | Done comments leave the list |
| 3 | Organized activities (gsi3 `ORGANIZED`): `status: cancelled`, remove all gsi attributes; search tokens are not deleted (backlog #36) | Done activities leave the list |
| 4 | Joined activities (gsi3 `JOINED`): per item, delete participant + `participantCount −1` in one transaction | Atomic; done items leave the list |
| 5 | Memberships (gsi3 `CIRCLES`, `CIRCLE_REQUESTS`): if owner and the circle's `ownerId` is still this account, hand ownership to an active moderator, else the earliest-joined active member (conditional on `ownerId`), or archive the circle and delete its tokens if nobody is left. Then delete the membership (+ `memberCount −1` if active) | A finished hand-over is skipped, so a retry never makes a second owner |
| 6 | Follow edges both ways with counter updates; if the other account is gone, the edge alone is deleted. Any other error fails the attempt | Atomic per edge; done edges leave the lists |
| 7 | Reactions: delete + counter decrements | Atomic per reaction |
| 8 | Sign-in identity, read from the private item: delete at the identity provider (Cognito `AdminDeleteUser` by `sub`; a missing user is a no-op), then the identity mapping (conditional on `uid`). Skipped if the mapping already belongs to a newer account of the same person | Runs before the private item is deleted, so a retry still knows which identity to remove |
| 9 | One `writeAll`: USER search tokens, blocks others placed on this account, and every item in `USER#<uid>` except `PROFILE` (private item, saves, blocks, notifications) | Deletes are idempotent |
| 10 | Delete the avatar from the media store | Idempotent; the key stays on the profile until step 12 |
| 11 | Put the username hold (`uid: null`, `releasedAt`, `ttl` + 30 d) | Same item each time |
| 12 | Overwrite the profile with the final record: empty username/displayName/bio, no avatar/interests/area/cell, `status: deleted`, `role: user`, `onboarded: false`, zero counts; keeps `settings`, `createdAt`; `deletedAt` = the request time; no index attributes, tokens, `purgeRequestedAt` or pending-list entry | Marks completion |

Every `queryAll` is capped at 10,000 items per list; a larger list is finished by the next
attempt. Content written by a request already in flight when the tombstone lands is hidden by the
owner filters even if the purge listed its parent before it existed.

### What is removed and what is kept after account deletion

| Data | Outcome |
|---|---|
| Profile item | Kept as a tombstone (step 11). Views render it as "Deleted account". |
| Private item (email, provider subject, terms, referral, age flags) | Deleted. |
| Identity mapping; identity at Cognito | Deleted. |
| Username | Held 30 days with `uid: null`, then expires by TTL. |
| Posts | Item kept with `status: removed`, body/hashtags/images cleared, indexes removed. `authorId`, `cell`, `areaLabel`, `interests`, `bodyHash`, counters and `createdAt` remain. `tag_ref`/`topic_ref` items remain. |
| Comments | Item kept with `status: removed`, body cleared; `authorId` remains. |
| Organized activities | Item kept with `status: cancelled` and all content (title, description, venue, cell, area label); all index attributes removed; ACT tokens remain; other users' participant items remain, so the activity still appears in their `GET /me/activities`. |
| Owned circles | Transferred, or archived (content kept, indexes and tokens removed). Slug item kept. |
| Memberships, participations, follows, reactions, saves, blocks (both directions), own notifications, USER tokens | Deleted. |
| Notifications this user caused in other inboxes | Kept until their TTL; the actor renders as "Deleted account". |
| Reports filed by or about the user (`REPORT#`, `REPORTED#`) | Kept. |
| Audit events (pseudonymous: uid, hashed IP) | Kept until their 400-day TTL. |
| Rate-limit counters, idempotency records (which hold full response bodies, e.g. a created post), duplicate markers | Kept until their TTLs (at most about one day after creation). |
| Media | Avatar and post images deleted. Uploads never attached to a post or avatar are not tracked and are not deleted. |

### Other deletions

| Action | Storage effect | Source |
|---|---|---|
| Delete post (author, admin, circle moderator) | `status: removed`; remove gsi1, gsi2, gsi4, gsi5 (gsi3 kept, so it stays in the author's list and export); images deleted. When the author deletes, body, hashtags and image keys are also erased (`deletedByAuthor: true`); moderator removals keep the text for review. | `modules/posts.ts` |
| Delete comment | `status: removed`, `body: ''`; parent `commentCount −1` in the same transaction | `modules/posts.ts` |
| Cancel activity | `status: cancelled`; remove gsi1, gsi2, gsi4; delete ACT tokens; gsi3 and gsi5 kept | `modules/activities.ts:263-269` |
| Moderation `removed` (resolve or takedown) | posts as "Delete post"; others: `status: removed`, remove gsi1, gsi2, gsi4, gsi5; comments also lose their body | `modules/safety.ts:58-74` |
| Auto-hide | `status: hidden`; indexes kept | `safety.ts:119-122` |
| Restore | only for `hidden` targets (indexes and images were kept): status flip to `scheduled` / `active` / `published`; `removed` targets are refused (`409 not_restorable`) | `modules/safety.ts` |
| Resolve a report | deletes every `REPORTED#<type>#<id>` reference for the target, so it can be reported again and the auto-hide count restarts | `modules/safety.ts` |
| Unblock, unsave, unfollow, leave | delete the edge item | |

Items no code path ever deletes: posts, comments, activities, circles, slugs, tag/topic
references and reports (all outside TTL). Report references are deleted when a report on the
target is resolved.

---

## Scaling notes (analysis)

> Everything in this section is analysis of the current design, not a description of behaviour.
> DynamoDB limits quoted here are AWS's published per-partition limits (about 3,000 read units and
> 1,000 write units per second per partition key value, adaptive capacity notwithstanding) and the
> 400 KB item limit; GSI write throttling back-pressures base-table writes.

### Hot partitions and fan-out visible in the code

| Partition / pattern | Why it concentrates load | Pressure |
|---|---|---|
| `GLOBAL#POST#<day>` (gsi4) | Every post outside a circle on a given day, one key. Read by every `type=global` feed and by `type=trending` without an origin (limit 400 per query, up to 15 day partitions). | Write: all daily posts; read: all global/trending traffic hits today's key. |
| `GLOBAL#ACT#<month>` (gsi4) | Every public activity starting in that month. | Same pattern per month. |
| `CIRCLES#ALL` (gsi4) | Every circle ever created, one key forever. | Read by every `radius=global` circle listing. |
| `REPORTS#OPEN` (gsi4) | Single queue key. | Low volume today; spikes during abuse waves. |
| `GEO4#<TYPE>#<g4>` / `GEO3#…` | A precision-4 cell (~39 × 19.5 km) covers a whole metro, a precision-3 cell (~156 km) a region; all posts/activities/circles of a dense city share one key. | Nearby reads fan out to up to 32 keys per request, each read up to 100 rows. |
| `GEO4#PERSON#<g4>` | All discoverable people in a metro; read with `limit 200` and no pagination. | Results silently truncated to the first 200 by sort key (`<cell5>#<uid>`) per partition, biasing toward lexicographically lower cells and older ids. |
| `TOK#<TYPE>#<2 chars>` | Two-character prefixes (e.g. common name prefixes) collect a large share of all users; queries read only the first 100 matches in sort order. | Search quality degrades (results biased to alphabetically first tokens / oldest ids) well before throughput limits. |
| `TOPIC#<interest>#<YYYYMM>` | Only 33 interests; each month's key receives every public post tagged with that interest. | Write and read hot spots for popular interests. |
| `TAG#<tag>` | Popular hashtags. | Same. |
| `AUDIT#<YYYYMMDD>` | Every audited action of the day in one base-table partition. | Writes only; volume tied to sign-ups, blocks, exports, deletions. |
| `USER#<uid>` of a popular account | Every follow/reaction/comment/join creates a notification item in the recipient's partition (kept 90 days); counters on the profile item are updated on every follow. | Single-item write contention on `followerCount`; large partitions. |
| Per-item counters | `rc_*`/`reactionTotal` on a viral post, `memberCount` on a large circle, `participantCount` (bounded at 500). | Single-item write rate. |
| `/feed?type=following` | 1–2 queries for follow edges + 1 gsi3 query per author (the caller plus at most 400 followees, because the 300 cap is checked after each 200-item page) on every page. | Read amplification grows with followees; the 300-followee cap also silently drops authors. |
| `loadBlockSet` | 2 queries (≤ 1000 rows each) on almost every read path, plus 1–2 point reads in the auth middleware per authenticated request. | Constant per-request overhead. |
| Inline account export | `queryAll` up to 10,000 items per list inside a single request. | Long request times; very large exports risk exceeding Lambda/API Gateway response limits. (The purge runs from SQS and resumes across attempts.) |

### Item size

Largest content items are bounded by validation: activity description ≤ 4000 chars, post body ≤
2000 chars, circle rules ≤ 10 × 200 chars, ≤ 12 tokens. Idempotency records hold a full response
body (one view object). None of these approach the 400 KB item limit. Notification partitions and
the global/geo partitions grow in item count, not item size.

### What would need to change at 1M+ users (analysis)

- **Shard global keys** (`GLOBAL#POST#<day>`, `GLOBAL#ACT#<month>`, `CIRCLES#ALL`,
  `REPORTS#OPEN`) with a suffix and scatter-gather reads, or precompute global/trending feeds
  asynchronously.
- **Finer geo partitions in dense areas** (adaptive precision or per-city sharding) and
  pagination for people discovery, so the 200-row cap does not truncate results.
- **Following feed**: move from fan-out-on-read to a per-user inbox written on post creation (or
  cap and cache), since cost now scales with followee count on every page.
- **Search**: the two-character token partitions and first-100 prefix reads do not scale in result
  quality; a dedicated search service or longer prefix partitions would be needed.
- **Counters**: sharded or stream-aggregated counters for hot posts, circles and accounts.
- **Asynchronous account export** (the purge already runs from a queue and resumes after
  failures).
- **Index maintenance via streams** instead of `writeAll` in the request path, removing the
  partial-failure windows listed in [Write paths](#write-paths) and cleaning orphan tokens.
- **Caching** of block sets and profile lookups, which are read on almost every request.
- **Confirm table configuration** (TTL on `ttl`, `ALL` projections, capacity mode, PITR), which is
  not represented in this repository.
