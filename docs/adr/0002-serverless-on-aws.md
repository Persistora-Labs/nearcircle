# ADR 0002 — Serverless on AWS (Lambda + API Gateway + DynamoDB + CloudFront)

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

- The infrastructure budget is ≤ $50/month.
- There is no operations team.
- Traffic is unknown and spiky: evenings and weekends.
- The brief excludes EKS, NAT gateways, load balancers, Redis, Kafka, OpenSearch and always-on compute.

## Decision

The API runs as one Lambda function (Node 22, arm64) behind an API Gateway HTTP API. The other pieces:

| Concern | Service |
| --- | --- |
| Data | DynamoDB on-demand |
| Static web app | S3 + CloudFront |
| Identity | Cognito |
| Secrets | SSM Parameter Store |
| Monitoring | CloudWatch |
| Infrastructure as code | Terraform |
| Deploys | GitHub Actions with OIDC |

## Consequences

- **Cost:** ~$0 at idle; it grows per request. Modeled at ≈ $15/month for 10k MAU (see [cost estimate](../operations/cost-estimate.md)).
- **Scaling:** no servers to patch, and multi-AZ by default.
- **Cold starts:** a cold start adds latency to the first request on a new execution environment. Mitigations:
  - small ESM bundle;
  - AWS SDK loaded lazily;
  - provisioned concurrency only if measurements justify it, since it costs money.
- **No managed full-text search.** Search uses a token index in DynamoDB; see [scaling plan](../architecture/scaling-plan.md).
- **Local development:** the `Table` interface has an in-memory implementation, so the whole product runs locally with no AWS account. The DynamoDB adapter still needs testing against real DynamoDB in staging.
