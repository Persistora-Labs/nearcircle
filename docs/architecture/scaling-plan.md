# Scaling plan: 100 → 10M members

The serverless stack (API Gateway, Lambda, DynamoDB on-demand, CloudFront) scales horizontally without re-architecture into the low millions. What changes with growth is mostly:

- read amplification of geo queries;
- hot partitions;
- the per-user cost of authentication and egress.

This plan lists what to watch and what to change at each stage. The trigger for each stage is a metric, not a date.

## Measured baseline (local)

Measured 2026-12-10 with `npm run load` ([tests/load/feed-load.mjs](../../tests/load/feed-load.mjs)).

**Setup**

| Item | Value |
| --- | --- |
| Target | Local API: a single Node process, file-backed in-memory table |
| Dataset | 271 items: seeded dev data plus test activity |
| Users | 3 signed-in sample accounts |
| Request mix | nearby feed 40 %, activities rail 30 %, global feed 20 %, interest feed 10 % |

**Results**

| Concurrency | Duration | Requests | Throughput | p50 | p95 | p99 | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | 20 s | 36,101 | 1,805 req/s | 5.2 ms | 8.0 ms | 10.8 ms | 0 |
| 50 | 15 s | 24,230 | 1,613 req/s | 30.4 ms | 38.7 ms | 44.6 ms | 0 |

**How to read this.** The measurement isolates the application layer: routing, auth verification, validation, ranking and view building. It costs about 0.55–0.6 ms of CPU per request and saturates one core at ~1.6–1.8k req/s; above that, latency grows by queueing.

**What it does not measure**:

- DynamoDB network latency, typically single-digit ms per query in-region.
- Lambda cold starts.
- API Gateway overhead.
- Behavior with a large dataset.

Lambda runs one request per execution environment, so production throughput scales with concurrency, not with one process.

**Next load test, before launch** (needs approval because it creates AWS charges):

- Run the same script against **staging** with `BASE` and `TOKENS` set.
- Use a synthetic dataset clearly marked as load-test data in an isolated staging table, then delete it. Never in production.
- Targets: p95 < 300 ms at 100 req/s sustained; no throttles.

## Stages

### Stage 0 — 100 to 1k members (launch, the Triangle)

- **Shape:** < 5 req/s peak. Everything fits in free tiers except fixed items. Cost ≈ $2–3/month.
- **Watch:**
  - Lambda cold-start p95 (bundle is ESM + minified; AWS SDK clients load lazily).
  - Activities reaching ≥ 2 participants.
- **Do:**
  - Nothing architectural.
  - Keep API Gateway throttling low (abuse cap) and Lambda reserved concurrency modest.

### Stage 1 — 1k to 10k (Triangle density, a second metro)

- **Shape:** ~10–30 req/s peak. Cost ≈ $15/month.
- **Watch:**
  - Read units per feed request (CloudWatch `ConsumedReadCapacityUnits` ÷ API count).
  - The size of the busiest geo partition. Precision-4 cells covering Raleigh–Cary will be the hottest.
- **Do:**
  - Add email notifications via SES, with queueing through SQS only if send volume needs smoothing.
  - Make the Cognito decision before 10k MAU (see the [cost estimate](../operations/cost-estimate.md)).

### Stage 2 — 10k to 100k (multiple metros)

- **Shape:** ~100–300 req/s peak. Cost ≈ $50–750/month, dominated by Cognito.
- **Pressure points and changes:**
  1. **Geo read amplification.** A 25 mi nearby query fans out over several precision-4 partitions and filters to the radius in code. Responses:
     - Cap the per-cell page size.
     - Pre-compute a per-cell "recent" window, so each query reads only the newest N items per cell.
     - Add a short (30–60 s) `Cache-Control: private` on feed responses.
  2. **Global streams.** Global feeds and activities read month-partitioned global index keys. Shard each month key into N suffixes (`#0..#7`) written round-robin and merged on read, before any single key approaches ~1,000 writes/s.
  3. **Counters** on hot items (reactions on a viral post). DynamoDB handles ~1k WCU per item partition, which is ample here; if needed, move to sharded counters plus periodic roll-up.
  4. **Trending** is computed from a bounded candidate set (≤ 200). Move it to a scheduled EventBridge job that writes a precomputed trending list per region every few minutes.
  5. **Media egress.** Generate a 400 px thumbnail at upload and set long `Cache-Control` on media.
  6. **Auth cost.** Stay on Cognito Lite, or replace it with first-party OIDC plus SES one-time codes.
  7. **Following feed.** Today each page issues one query per followed account. That is up to 300 followees plus self, run 10 in parallel, then merged. This is fine at launch but grows linearly with follow count. Move to fan-out-on-write early in this stage: DynamoDB Streams → Lambda writes a per-follower inbox item, and the feed becomes one query. Keep read-time merge only for the few accounts with very large follower counts.

### Stage 3 — 100k to 1M (national, some international)

- **Shape:** 1–3k req/s peak. Cost ≈ $1–8k/month.
- **Changes:**
  - **Following-feed inboxes at scale.** Add TTL on inbox items (e.g. 30 days) and a per-follower cap. Handle celebrity accounts with read-time merge.
  - **Search.** The token index (prefix tokens on names and titles) becomes write-heavy for popular terms. Shard token partitions by suffix, or introduce a managed search tier only when justified by usage. OpenSearch Serverless has a significant minimum cost.
  - **Moderation at volume.** Add queues per region, circle-moderator tooling, and automated signals (rate of reports per account, new-account velocity). Rules only; no paid AI unless the cost model allows.
  - **Multi-region read latency.** CloudFront already serves the static app globally. For API latency outside North America, consider DynamoDB global tables plus a second region's API, active-active for reads. Writes stay home-region first.
  - **Operations.** Formal on-call, error budgets, structured dashboards, canary deploys. Lambda alias weighted routing is already the deployment primitive.

### Stage 4 — 1M to 10M (global)

- **Shape:** 10–30k req/s peak.
- **Changes:**
  - Split the monolith along existing module seams where scaling profiles diverge. Likely first: feed/read path, media, notifications. Each gets its own function and, where useful, its own table.
  - Region-local data residency for EU/UK/India members, if required by law. The geo-partitioned key design makes per-region tables natural.
  - Replace Cognito if still used: per-MAU pricing at this scale is a major cost.
  - Negotiate AWS pricing (Savings Plans for Lambda, CloudFront commitments).
  - Content delivery: separate media domain, image variants per device class, AVIF/WebP negotiation.

## Limits to keep an eye on

| Limit | Default | Notes |
| --- | --- | --- |
| Lambda account concurrency | 1,000 (new accounts may start far lower) | Request an increase before Stage 2 if needed |
| API Gateway account throttle | 10,000 req/s, burst 5,000 | Stage-level throttles are set much lower on purpose |
| DynamoDB per-partition throughput | ~3,000 RCU / 1,000 WCU | The reason for sharding global keys and counters |
| DynamoDB item size | 400 KB | Items are small; participant and member lists are separate items |
| HTTP API payload | 10 MB; Lambda sync payload 6 MB | Image uploads are ≤ 1.6 MB |
