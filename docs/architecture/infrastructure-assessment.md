# Existing infrastructure: reuse assessment

**Date:** 2026-12-10
**Method:** read-only inspection with the owner's AWS CLI profile (`describe`/`list`/`get` calls only), public DNS lookups, and the GitHub API. Nothing was created, changed or deleted.

> This repository is public. Account identifiers, policy identifiers and registrar security settings were reported to the owner privately and are deliberately left out of this document.

## Findings

| Area | Finding | Impact on NearCircle |
| --- | --- | --- |
| **Domain `nearcircle.com`** | Public DNS points to a domain-marketplace's nameservers, and the site redirects to a marketplace listing. The domain appears to be **for sale and not owned** by Persistora Labs. | **Launch blocker.** OAuth redirect URIs, email (SES/DKIM), TLS certificates and the brand all depend on it. Acquire it, or choose another domain, before any production deploy. The Terraform DNS resources are behind a `manage_dns` flag that defaults to off. |
| **Route 53** | A hosted zone exists for the organization's own domain (`persistoralab.com`). Registrar settings on that domain need attention; details were sent privately. | Usable as a fallback for staging hostnames (e.g. `nearcircle-staging.persistoralab.com`) if the owner prefers. Not used without approval. |
| **AWS Organizations guardrails** | A Service Control Policy on the account **denies describe/list calls** for Cognito, DynamoDB, Lambda, API Gateway, EC2, ELB and SES. | Terraform must read every resource it manages, so it **cannot plan or apply** those services in this account. The owner must decide between (a) a dedicated workload account per environment, recommended and the AWS-standard pattern, or (b) an SCP change scoped to NearCircle resources. Either is a major IAM/Organizations change and needs explicit approval. |
| **S3, CloudFront, ACM** | No existing buckets, distributions or certificates. | Nothing to reuse; nothing to collide with. |
| **IAM OIDC providers** | No GitHub Actions OIDC provider. | Created by the `envs/account` Terraform root, after approval. |
| **AWS Budgets / Cost Anomaly Detection** | None configured. | Created by `envs/account`. Recommended as the very first apply, because they are free and cap surprises. |
| **GitHub `Persistora-Labs/nearcircle`** | Exists, empty, **public**. | Nothing is pushed until the owner confirms. A public repo means no secrets, account ids or internal hostnames may be committed: the repo, CI and docs are written that way. Environments `staging` and `production` (with required reviewers) must be created in the repo settings. |

## Recommendation

1. **Domain.** Decide first: buy `nearcircle.com` or pick an alternative. Everything public-facing waits on this.
2. **Accounts.**
   - Create dedicated `nearcircle-staging` and `nearcircle-production` member accounts under the existing organization, with the SCP not applied there or narrowed.
   - This isolates blast radius and billing, keeps the 10k-MAU Cognito free tier per organization, and lets the budget alarms be per-account.
3. **Bootstrap order** (each step needs approval because it creates resources):
   1. `envs/account`: budget, anomaly detection and the GitHub OIDC provider.
   2. The Terraform state bucket.
   3. `envs/staging`.
   4. A staging smoke test.
   5. `envs/production`.
4. **Reuse** the organization's Route 53 zone only for interim staging hostnames, and only if the owner wants that.
