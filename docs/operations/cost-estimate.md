# Cost estimate

**Target:** ≤ $50/month for production plus staging until product–market fit.
**Region:** us-east-1. Nothing has been deployed, so every figure here is an estimate from a model, not a bill.

## Unit prices used

| Service | Price used | Source |
| --- | --- | --- |
| DynamoDB on-demand | $0.125 per million read request units; $0.625 per million write request units; storage $0.25/GB-month; PITR $0.20/GB-month | Rates checked on [aws.amazon.com/dynamodb/pricing](https://aws.amazon.com/dynamodb/pricing/) (after the Nov 2024 cut); storage/PITR from memory |
| Cognito user pools | 10,000 MAU free per account/organization for direct and social sign-in (Lite and Essentials). Beyond that, Essentials is $0.015/MAU; Lite is $0.0055/MAU up to 100k MAU, then $0.0046 | Checked on [aws.amazon.com/cognito/pricing](https://aws.amazon.com/cognito/pricing/) |
| API Gateway HTTP API | $1.00 per million requests | From memory — verify |
| Lambda arm64 | $0.20 per million requests + $0.0000133334 per GB-second; always-free 1M requests and 400k GB-s/month | From memory — verify |
| CloudFront | always-free 1 TB egress and 10M requests/month; then about $0.085/GB in North America | From memory — verify |
| API Gateway → internet egress | about $0.09/GB | From memory — verify |
| CloudWatch | Logs $0.50/GB ingested; 10 alarms free, then $0.10/alarm-month | From memory — verify |
| Route 53 | $0.50/hosted zone-month + $0.40 per million queries | From memory — verify |
| SSM Parameter Store (standard), Budgets (first two), Cost Anomaly Detection | Free | From memory — verify |

Check every "verify" row in the [AWS Pricing Calculator](https://calculator.aws/) before committing money.

## Traffic model (assumptions)

- An average **monthly** active user makes **300 API requests a month** (about 10 sessions of 30 calls).
- An average request costs:
  - Lambda: 512 MB for ~80 ms. The local load test measured ~0.6 ms of CPU per request; the rest of the 80 ms budget is DynamoDB round-trips and cold starts.
  - DynamoDB: ~10 read units and ~1 write unit (rate-limit counters, notifications and content writes, averaged over mostly-read traffic).
  - Logs: ~1 KB.
- From these assumptions, the cost **per million API requests** is about $4. Itemized:

  | Item | Per million requests |
  | --- | --- |
  | API Gateway | $1.00 |
  | Lambda requests | $0.20 |
  | Lambda compute | $0.53 |
  | DynamoDB reads | $1.25 |
  | DynamoDB writes | $0.63 |
  | Logs | $0.50 |
  | **Total** | **≈ $4.10** |

- Images: up to 4 per post, ≤ 1,600 px and ≤ 1.5 MB, usually 150–300 kB after client re-encoding. Assume ~20 MB of CDN egress per MAU/month.

## Monthly estimate by scale (production)

These assume the Cognito Lite tier.

| MAU | API requests | Request-driven | Cognito | CDN + API egress | Storage, logs, fixed | **Total / month** |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 30 k | ~$0 (free tiers) | $0 | $0 | ~$1.50 | **≈ $2** |
| 1,000 | 0.3 M | ~$1 | $0 | $0 | ~$1.50 | **≈ $3** |
| 10,000 | 3 M | ~$12 | $0 | ~$0 (inside 1 TB free) | ~$2 | **≈ $15** |
| 15,000 | 4.5 M | ~$18 | ~$28 | ~$0 | ~$2 | **≈ $48** ← budget ceiling |
| 100,000 | 30 M | ~$123 | ~$495 | ~$100 | ~$15 | **≈ $730** |
| 1,000,000 | 300 M | ~$1,230 | ~$4,635 | ~$1,900 | ~$100 | **≈ $7,900** |
| 10,000,000 | 3 B | ~$12,000 | not modelled — replace (below) | ~$15,000 (tiered CDN pricing) | ~$1,000 | **order of $30–60k** |

Staging adds about $1–2/month at idle: a second table, function, distribution and pool, all pay-per-use. It shares the Cognito free tier with production.

### What this tells us

1. **The $50 budget holds to roughly 12–15k MAU.** Below 10k MAU the bill is dominated by fixed items (alarms, the hosted zone) and is under $20.
2. **Cognito is the biggest line item from 10k MAU to 1M MAU.** Plan the decision at ~8k MAU:
   - **Option A: stay on Lite.** This is the default in Terraform.
   - **Option B: replace Cognito** with first-party OIDC (Google and Apple directly) plus email one-time codes via SES. This removes per-MAU cost but makes us responsible for auth security. Use Essentials only if its extra features are needed.
3. **Egress is the next lever.** Before ~100k MAU, add thumbnails (a 400 px variant for feeds) and long-lived cache headers on media.
4. **DynamoDB is not the bottleneck on cost** at any modeled scale, provided the read amplification of the nearby feed stays ~10 RRU per request. See the [data model](../architecture/data-model.md) and the [scaling plan](../architecture/scaling-plan.md).

## Guardrails (in Terraform, not yet applied)

- An AWS Budgets monthly cost budget with email alerts at 50 %, 80 % and 100 % of actual spend, and 100 % forecasted.
- Cost Anomaly Detection on a per-service monitor.
- API Gateway stage throttling (burst/rate limits), plus per-account rate limits in the app. Together these cap the cost of abuse.
- Lambda reserved concurrency (optional variable). It is a hard ceiling on parallel executions and therefore on spend rate.
- No NAT gateways, load balancers, OpenSearch, ElastiCache, WAF or provisioned capacity.

## Not included

- **The `nearcircle.com` domain itself.** It currently appears to be listed for sale, so the purchase price is unknown. Renewal for a standard `.com` is typically on the order of $10–15/year.
- **Apple Developer Program membership**, needed for Sign in with Apple: $99/year.
- **Legal review.**
- **SES dedicated IPs.** Not needed.
