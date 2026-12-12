# NearCircle infrastructure (Terraform)

Serverless AWS infrastructure for NearCircle: a static SPA on S3 + CloudFront, an API on
API Gateway (HTTP API) + Lambda, DynamoDB, Cognito, and SSM Parameter Store, in `us-east-1`.
It is sized for a budget of **$50/month or less for the whole account**. It uses no VPC, NAT
gateway, load balancer, OpenSearch, ElastiCache, WAF, provisioned capacity or customer-managed
KMS key, and nothing runs when there is no traffic.

## Current status (December 2026)

- **`envs/account` and `envs/staging` are applied** in a dedicated NearCircle member account in
  AWS Organizations. Their state is in that account's state bucket under `nearcircle/account/`
  and `nearcircle/staging/`.
- **Staging is deployed.** The deploy workflow has published the API (alias `live`) and the web
  build to it.
- **`envs/production` has not been planned or applied.**

The account ID and the state bucket name are not in this repository (see below). Ask the owner
for them and for credentials.

## Before you apply

- **Applying creates paid resources and requires the owner's explicit approval.** The account
  owner runs `terraform plan` and `terraform apply` for every root, or approves each run
  explicitly, after reading the plan.
- **Verify ownership of `nearcircle.com` first.** DNS resources are optional and off by default
  (`manage_dns = false`). Turn `manage_dns = true` on, and set `site_domain` and
  `hosted_zone_id`, only after three things are true: the domain's ownership is verified, its
  Route 53 public hosted zone exists, and the registrar delegates to that zone. Until then the
  site runs on the CloudFront hostname, the API on the API Gateway hostname, and sign-in on the
  Cognito prefix domain.
- **Use the dedicated NearCircle account.** The account first considered for NearCircle has a
  Service Control Policy that denies describe/list calls on Cognito, DynamoDB, Lambda, API
  Gateway, EC2, ELB and SES. Terraform must read every resource it manages on each plan, so it
  cannot manage those services there. NearCircle therefore runs in its own member account in
  AWS Organizations, where those calls are allowed. Apply `envs/account` in the same account
  the environments use.
- **Keep account identifiers out of the repository.** The repository is public. No account ID
  or SCP ID is written anywhere in it. `backend.hcl` and `terraform.tfvars` are git-ignored;
  keep it that way.

## Layout

```
infrastructure/terraform/
  modules/nearcircle/          one environment (staging or production)
    main.tf                    names, hostnames, CSP, shared locals
    dynamodb.tf  s3.tf  cloudfront.tf  functions/*.js.tftpl
    api.tf  lambda.tf  iam.tf  ssm.tf  cognito.tf  dns.tf  monitoring.tf
    variables.tf  outputs.tf  versions.tf
  envs/account/                applied once per AWS account: GitHub OIDC provider, budget,
                               cost anomaly detection
  envs/staging/                root module -> modules/nearcircle (environment = "staging")
  envs/production/             root module -> modules/nearcircle (environment = "production")
```

Each root has `versions.tf` (Terraform >= 1.11, `hashicorp/aws ~> 6.0`, `hashicorp/random`,
`hashicorp/archive`) and `providers.tf` (region `us-east-1`, default tags `Project=nearcircle`,
`Environment=<env|account>`, `ManagedBy=terraform`). Each root also has a partial S3 backend
(`backend "s3" {}`), a `backend.hcl.example`, and a `terraform.tfvars.example`. The
`.terraform.lock.hcl` files were generated on Windows. Before using another OS, add its
checksums with `terraform providers lock -platform=linux_amd64 -platform=darwin_arm64 -platform=windows_amd64`.

## Bootstrap order

1. **State bucket (manual, one time).** The state bucket is not managed by Terraform, which
   avoids a root that stores its state inside itself. The owner creates it once with
   versioning, Block Public Access, default encryption and a TLS-only policy. Pick a unique
   name; the example below uses the placeholder `nearcircle-tfstate-<suffix>`:

   ```sh
   B=nearcircle-tfstate-<suffix>
   aws s3api create-bucket --bucket "$B" --region us-east-1
   aws s3api put-bucket-versioning --bucket "$B" --versioning-configuration Status=Enabled
   aws s3api put-public-access-block --bucket "$B" --public-access-block-configuration \
     BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   aws s3api put-bucket-ownership-controls --bucket "$B" \
     --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
   aws s3api put-bucket-encryption --bucket "$B" --server-side-encryption-configuration \
     '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
   aws s3api put-bucket-policy --bucket "$B" --policy "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"DenyInsecureTransport\",\"Effect\":\"Deny\",\"Principal\":\"*\",\"Action\":\"s3:*\",\"Resource\":[\"arn:aws:s3:::$B\",\"arn:aws:s3:::$B/*\"],\"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}"
   ```

   State files contain secrets (see below). Restrict the bucket to the people who run
   Terraform. Locking uses S3 native lock files (`use_lockfile = true`), so no DynamoDB lock
   table is needed.

2. **`envs/account`**:
   `cp backend.hcl.example backend.hcl`, then `cp terraform.tfvars.example terraform.tfvars`,
   and edit both. Run `terraform init -backend-config=backend.hcl`, then
   `terraform plan -out tfplan`. After review and approval, run `terraform apply tfplan`.
   Confirm the budget and anomaly emails from the inbox.
   - If creating the anomaly monitor fails with a limit error, the account already has AWS's
     default SERVICE monitor. Set `create_anomaly_monitor = false` and
     `existing_anomaly_monitor_arn = "<its ARN>"`.
3. **`envs/staging`**: same steps. `staging_basic_auth_b64` is required. Afterwards:
   - confirm the alarm email subscription;
   - copy the outputs into the GitHub `staging` environment (see "Wiring CI");
   - run the deploy workflow. Until the first deploy, the API returns `503 not_deployed` from a
     placeholder and the site bucket is empty.
4. **`envs/production`**: same steps, with the GitHub `production` environment.
5. **Later, optional:** after domain verification, set `manage_dns = true`, `site_domain` and
   `hosted_zone_id`, then apply. Re-copy the changed outputs (`site_url`, `api_url`,
   `cognito_domain`, `media_base_url`) to GitHub, then redeploy both the web app and the API.
   The new hostnames take effect only after the web build and a new Lambda version use them.
   With `manage_dns`, the default `execute-api` endpoint is disabled and the Cognito prefix
   domain is replaced by `auth.<site_domain>`.

The environment roots derive the OIDC provider ARN from the current account. Set
`github_oidc_provider_arn` only if the provider lives elsewhere.

## What each environment creates

| Area | Resources |
| --- | --- |
| Data | DynamoDB table `nearcircle-<env>`: on-demand, `pk`/`sk` (S), GSIs `gsi1`..`gsi5` keyed `gsiNpk`/`gsiNsk` (S, projection ALL), TTL on `ttl`, PITR on, AWS owned encryption, deletion protection (on in production) |
| Storage | Private S3 buckets `nearcircle-<env>-web-<rand>` and `nearcircle-<env>-media-<rand>`: Block Public Access, BucketOwnerEnforced, SSE-S3, TLS-only policy, read only by this distribution via OAC, abort incomplete multipart uploads after 1 day. No versioning, so deleted media is really gone. |
| Edge | CloudFront (PriceClass_100, HTTP/2+3, IPv6). Default behavior -> web bucket with a viewer-request function: SPA fallback, plus Basic Auth on staging. `/media/*` -> media bucket with a function that validates the key and strips `/media`. Response headers policies (below). |
| API | HTTP API with CORS for the site origin(s), `$default` route -> Lambda proxy (payload 2.0) on alias `live`, `$default` stage with throttling and JSON access logs |
| Compute | Lambda `nearcircle-<env>-api`: nodejs22.x, arm64, 512 MB, 10 s, no VPC, X-Ray off. Created from a placeholder zip; alias `live`; log group (30 days production / 14 days staging) |
| Queue | SQS `nearcircle-<env>-account-purge` (SSE-SQS, visibility 6x the function timeout, 4-day retention) with dead-letter queue `-account-purge-dlq` (14 days, 10 attempts, redrive limited to the purge queue). Lambda SQS trigger on alias `live`: batch 1, at most 2 concurrent, partial batch failures. See `queue.tf` and the [deletion runbook](../../docs/runbooks/account-deletion-and-data-requests.md). |
| Secrets | SSM SecureString `/nearcircle/<env>/cursor-secret` and `/nearcircle/<env>/ip-hash-salt` (generated) |
| Identity | Cognito user pool (email username, case-insensitive, email verification, 12+ char password with all classes, deletion protection in production, threat protection off), public app client (code + PKCE, `openid email profile`, token revocation, no user-existence errors), Google/Apple IdPs when configured, hosted UI domain |
| IAM | Lambda execution role (least privilege, below) and the GitHub deploy role |
| Monitoring | SNS topic + optional email subscription. Alarms: Lambda Errors, Throttles, p95 Duration; API 5xx; DynamoDB ThrottledRequests + SystemErrors (one metric-math alarm); account-purge dead-letter queue not empty |
| DNS (optional) | ACM cert (site, `api.`, `auth.`) with DNS validation, A/AAAA alias for the site, A alias for `api.` (regional custom domain) and `auth.` (Cognito custom domain), SES domain identity with Easy DKIM |

### Lambda environment

From `apps/api/src/config.ts` and `lambda.ts`: `STAGE`, `AUTH_MODE=cognito`,
`COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `TABLE_NAME`, `MEDIA_BUCKET`,
`ALLOWED_ORIGINS` (site origin, plus `http://localhost:5173` on staging),
`PUBLIC_BASE_URL` (= `site_url`), `MEDIA_BASE_URL` (= `site_url` + `/media`),
`PURGE_QUEUE_URL` (account purges; without it the API purges in-process), and
`SECRET_PARAMETERS` (the two SSM names). At cold start, `lambda.ts` maps the two SSM names to
`CURSOR_SECRET` and `IP_HASH_SALT`.

### IAM

- **Lambda role**:
  - `logs:CreateLogStream` and `logs:PutLogEvents` on its log group.
  - DynamoDB `GetItem`, `BatchGetItem`, `PutItem`, `UpdateItem`, `DeleteItem`,
    `ConditionCheckItem` and `Query` on the table, plus `Query` on its indexes.
    `TransactWriteItems` is authorized per item.
  - `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` on `media/avatars/*` and
    `media/posts/*` only.
  - `ssm:GetParameters` on the two parameters. The AWS managed `aws/ssm` key needs no
    `kms:Decrypt` grant.
  - `cognito-idp:ListUsers` and `AdminDeleteUser` on this pool (account deletion).
  - `sqs:SendMessage` on the purge queue (`DELETE /me`), and `sqs:ReceiveMessage`,
    `DeleteMessage` and `GetQueueAttributes` on it for the SQS trigger.
- **Deploy role** `nearcircle-<env>-github-deploy`:
  - Trust: only the account's GitHub OIDC provider, with `aud = sts.amazonaws.com` and
    `sub = repo:Persistora-Labs@364960938/nearcircle@1492153283:environment:<env>`.
    The repository uses GitHub's immutable OIDC subjects, which pin the owner and repository
    IDs so a renamed or re-created repository can't match. If deploys fail with
    "Not authorized to perform sts:AssumeRoleWithWebIdentity", compare
    `github_oidc_subject_prefix` with `sub_claim_prefix` from
    `gh api repos/Persistora-Labs/nearcircle/actions/oidc/customization/sub`.
  - Permissions:
    - `s3:ListBucket`, `s3:PutObject` and `s3:DeleteObject` on the web bucket;
    - `cloudfront:CreateInvalidation` on this distribution;
    - `lambda:UpdateFunctionCode`, `PublishVersion`, `GetFunction` and
      `GetFunctionConfiguration` on this function;
    - `lambda:UpdateAlias` and `GetAlias` on this function and its `live` alias (Lambda checks
      alias actions against the function's own ARN).
  - CI never runs Terraform and has no other access.

## Secrets: what they are and how to supply them

| Value | Root | Kind | How it is supplied |
| --- | --- | --- | --- |
| `staging_basic_auth_b64` | staging | sensitive variable, **required** | uncommitted `terraform.tfvars` or `TF_VAR_staging_basic_auth_b64`; `printf '%s' 'user:<long random password>' \| base64` |
| `google_client_secret` | staging, production | sensitive variable, optional | uncommitted `terraform.tfvars` / `TF_VAR_google_client_secret` |
| `apple_private_key` | staging, production | sensitive variable, optional | `TF_VAR_apple_private_key="$(cat AuthKey_<id>.p8)"` (recommended), or a heredoc in the uncommitted `terraform.tfvars` |
| `CURSOR_SECRET`, `IP_HASH_SALT` | staging, production | **generated** with `random_password` | written to SSM SecureString parameters, which the Lambda reads at cold start; nobody has to handle them |

- **The state file holds secrets.** Every value above is stored in plain text in the Terraform
  state: the generated secrets, the Basic Auth value and the IdP secrets. That state sits in
  the encrypted, private state bucket. Treat access to that bucket as access to the secrets.
- **Non-secret inputs** (`google_client_id`, `apple_services_id`, `apple_team_id`,
  `apple_key_id`, `alarm_email` and the domain settings) also belong in `terraform.tfvars`.
  That file is git-ignored by `infrastructure/terraform/.gitignore`; the repository root
  `.gitignore` only ignores `*.auto.tfvars`.
- **The IdPs are optional.** The Google provider is created only when `google_client_id` is
  set. The Apple provider is created only when `apple_services_id`, `apple_team_id` and
  `apple_key_id` are set. A precondition then requires the matching secret.
- **Rotating secrets.** To rotate a generated secret, run
  `terraform apply -replace=module.nearcircle.random_password.cursor_secret` (or
  `ip_hash_salt`), then publish a new Lambda version, which picks the value up at cold start.
  Rotating the cursor secret only invalidates open pagination cursors. Rotating the IP salt
  breaks correlation with older IP hashes.

## Staging protection

- **Edge Basic Auth.** On staging, every CloudFront request (web and `/media/*`) must carry
  `Authorization: Basic <staging_basic_auth_b64>`. A viewer-request CloudFront Function checks
  it before the cache, so cached content is protected too. Production gets the same function
  with the check disabled.
- **The Basic Auth value is not a strong secret.** It is embedded in the function code, so
  anyone in the AWS account with CloudFront read access can see it. It keeps the public and
  search engines out; it is not user authentication. Rotate it by changing the variable and
  applying.
- **No indexing.** Staging responses carry `X-Robots-Tag: noindex, nofollow`.
- **The staging API is not behind Basic Auth.** It is cross-origin and guarded by Cognito
  tokens like production. Its public endpoints (`/health`, signed-out reads) are reachable.
- **Local development against staging.** Staging also allows `http://localhost:5173` for CORS
  and the Cognito callback/logout URLs, so a local dev server can sign in against staging. Set
  `local_dev_origins = []` to turn this off. Production never allows localhost.
- **GitHub environments.** Create `staging` and `production` environments in GitHub. Give
  `production` required reviewers and restrict it to the main branch. The deploy roles trust
  only their matching environment name.

## Wiring CI (outputs -> GitHub environment variables)

CI never runs Terraform. After an apply, the owner copies `terraform output` values into the
matching GitHub environment as variables. None of these values are secrets.

| Output | Used as |
| --- | --- |
| `deploy_role_arn` | `role-to-assume` for `aws-actions/configure-aws-credentials` |
| `web_bucket_name` | `aws s3 sync apps/web/dist s3://<bucket>` |
| `cloudfront_distribution_id` | `aws cloudfront create-invalidation` |
| `api_function_name`, `api_alias_name` | Lambda code deploy (below) |
| `api_url` | `VITE_API_URL` (no trailing slash; the app appends `/v1`) |
| `cognito_domain` | `VITE_COGNITO_DOMAIN` (hostname only) |
| `cognito_client_id` | `VITE_COGNITO_CLIENT_ID` (also `VITE_AUTH_MODE=cognito`) |
| `site_url`, `media_base_url`, `cognito_user_pool_id` | smoke tests and reference |

Deploy steps the role permits:

- **Web:**
  - `aws s3 sync apps/web/dist s3://$WEB_BUCKET --exclude "*.map"`. Leave out `.map` files
    unless you want the source public.
  - Upload `index.html`, `sw.js`, `theme-init.js` and `manifest.webmanifest` with
    `Cache-Control: no-cache`; set `Content-Type: application/manifest+json` explicitly for the
    manifest. Upload `assets/*` with `Cache-Control: public, max-age=31536000, immutable`.
  - Do not `--delete` old `assets/` files right away: open tabs and the service worker may
    still request the previous build's chunks.
  - Then run `aws cloudfront create-invalidation --paths "/*"`. The first 1,000 paths per month
    are free. SPA routes are cached under `/index.html` because the function rewrites the URI
    first.
- **API:**
  - Zip `apps/api/dist/lambda.mjs` (at the zip root).
  - `aws lambda update-function-code --function-name $FN --zip-file fileb://api.zip`
  - `aws lambda wait function-updated-v2 --function-name $FN`. Use the `-v2` waiters; they
    rely on `GetFunction`. The role has no `GetFunctionConfiguration`.
  - `V=$(aws lambda publish-version --function-name $FN --query Version --output text)`
  - `aws lambda update-alias --function-name $FN --name live --function-version $V`
  - Record `$V` and the previous version in the job summary for rollback.

**Lambda configuration changes reach traffic only after the next deploy.** Terraform owns the
function's configuration (environment variables, memory, timeout), but the `live` alias points
at an immutable published version. After an apply that changes configuration, run the API
deploy (or publish a version and move the alias by hand). Terraform ignores the function's
code and the alias version, so an apply never rolls the API back.

## Rollback

- **API:** move the alias back to the previous published version. It takes effect
  immediately, with no rebuild:
  ```sh
  aws lambda list-versions-by-function --function-name nearcircle-production-api --query 'Versions[].[Version,LastModified,Description]'
  aws lambda update-alias --function-name nearcircle-production-api --name live --function-version <previous>
  ```
  Then fix forward through CI. Use a person's credentials with Lambda access; the deploy role
  can do the same. Note that a rollback also restores the configuration that version was
  published with.
- **Web:** re-run the deploy workflow for the previous commit, then invalidate.
- **Infrastructure:** revert the Terraform change and plan/apply. DynamoDB PITR allows a
  restore to any second in the last 35 days, into a new table.

## Content Security Policy and headers

The web response headers policy sends these headers:

- **CSP:**
  ```
  default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:;
  font-src 'self'; connect-src 'self' <api> https://<cognito domain>; manifest-src 'self';
  worker-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self';
  frame-ancestors 'none'; upgrade-insecure-requests
  ```
- `Strict-Transport-Security: max-age=63072000; includeSubDomains`. Preload is off; turn it on
  only deliberately.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy`, which allows only `geolocation=(self)` and turns off camera,
  microphone, payment, USB and motion sensors.

How it fits the app, and what to change if something breaks:

- **Built for this app.** The app has no inline scripts (`theme-init.js` is external for this
  reason), no third-party fonts, scripts or map tiles, and media is same-origin under
  `/media/`. React `style={...}` props go through the CSSOM, which `style-src 'self'` allows.
- **If a library later injects `<style>` tags**, add hashes or `'unsafe-inline'` to
  `style-src` in `modules/nearcircle/main.tf`. Adding analytics, maps or external images also
  needs CSP changes there.
- **API origin.** With `manage_dns`, `<api>` is exactly `https://api.<site_domain>`. Without a
  custom domain it is `https://*.execute-api.us-east-1.amazonaws.com`. The API's CORS needs
  the CloudFront hostname, so naming the exact execute-api host in the CSP would create a
  dependency cycle.
- **Media headers.** Media responses get `default-src 'none'; img-src 'self'`, `nosniff`, HSTS
  and `Cross-Origin-Resource-Policy: cross-origin`, mirroring the local media server.
- **Test before production.** Check every page on staging (browser console) before applying
  CSP changes to production.

## Cost notes

Costs are approximate us-east-1 list prices; verify current pricing. At low traffic the whole
account should cost a few dollars a month.

- **Fixed costs**
  - **CloudWatch alarms:** about $1.30/month per environment, about $2.60 for both. The
    alarms are Errors, Throttles, p95 Duration, API 5xx, purge DLQ, plus one DynamoDB
    metric-math alarm over 8 metrics. Set `alarms_enabled = false` to drop them.
  - **Route 53:** the hosted zone is $0.50/month, only with `manage_dns`. The zone is
    pre-existing and not created here.
- **Usage-based** (about $0 when idle)
  - **Lambda:** free tier of 1M requests and 400k GB-s per month.
  - **API Gateway HTTP API:** about $1.00 per million requests.
  - **DynamoDB on demand:** per-request pricing; PITR about $0.20/GB-month.
  - **CloudFront:** the always-free tier covers 1 TB and 10M requests per month; CloudFront
    Functions get 2M free invocations.
  - **S3:** storage and requests.
  - **SQS:** an idle Lambda SQS trigger keeps long-polling the purge queue. Those requests
    count against the 1M-requests/month free tier (per account), then cost $0.40 per million.
    Expect cents per month at most.
  - **CloudWatch Logs:** about $0.50/GB ingested; retention is 14/30 days.
  - **SES:** about $0.10 per 1,000 emails, if used.
- **Cognito.** The tier defaults to **LITE**:
  - Lite and Essentials both include **10,000 free MAU** per account/organization for direct
    and social sign-in. Beyond that, Essentials costs **$0.015/MAU** and Lite is tiered from
    **$0.0055/MAU**.
  - SAML/OIDC federation has a separate **50 MAU** free allowance. Google and Apple count as
    social sign-in, not SAML/OIDC.
  - Lite supports the **classic hosted UI**: the `/oauth2/authorize` and `/oauth2/token`
    endpoints that `apps/web/src/lib/auth.ts` uses with PKCE. It does not support the newer
    branded managed login, which the app does not need.
  - `cognito_managed_login_version = 2` requires `ESSENTIALS` or `PLUS`; it creates a default
    managed-login style.
  - Threat protection ("advanced security") is off.
- **Cognito email.** The pool uses `COGNITO_DEFAULT`, which has a **low daily sending quota
  (about 50 emails/day; verify the current limit)**. That is enough for staging and a soft
  launch.
  - To send through SES instead: set `manage_dns`, let the SES identity verify (DKIM), request
    SES production access, and then set `cognito_email_from` in a second apply.
  - SES starts in the sandbox: it can only send to verified addresses until production access
    is granted.
- **Free.**
  - SSM Standard parameters (used instead of Secrets Manager, which costs $0.40 per secret per
    month).
  - ACM public certificates.
  - The first two AWS Budgets.
  - Cost Anomaly Detection.
- **Guards.**
  - The $50 monthly budget alerts at 50/80/100% actual and 100% forecasted.
  - Cost anomaly emails (DAILY, impact >= $5).
  - API Gateway throttling: staging 20 burst / 10 rps; production 100 burst / 50 rps.
  - Optional `lambda_reserved_concurrency`. Reserving concurrency requires at least 100
    unreserved executions to remain, so it may be unavailable on new accounts with a low
    concurrency quota.

## Notes and assumptions

- **Table keys.** `pk`/`sk` and `gsi1pk`/`gsi1sk` .. `gsi5pk`/`gsi5sk` are all strings
  (`apps/api/src/store/table.ts` `indexKeys`). The TTL attribute is `ttl`, in epoch seconds.
- **Media URLs.** The API returns media URLs as `MEDIA_BASE_URL/<key>`, with keys like
  `avatars/<uid>/<id>.webp`. CloudFront serves `/media/*` from the media bucket and strips the
  prefix. Browsers upload images through the API (raw body), never to S3 directly, so the
  media bucket has no CORS.
- **SPA fallback.** Paths under `/assets/` and `/icons/`, and root-level files (`/sw.js`,
  `/manifest.webmanifest`, `/robots.txt`, `/logo.svg`, `/theme-init.js`), are served as-is.
  Every other path becomes `/index.html`, including paths with dots such as `/u/some.name`
  (usernames may contain dots).
- **Cognito domains.** The default prefix domain is `nearcircle-<env>`, which must be globally
  unique per region; override it with `cognito_domain_prefix`. With a custom domain, Cognito
  requires `site_domain` to resolve first; Terraform orders this.
- **Placeholder zip.** `archive_file` writes the placeholder zip to `<root>/.build/`, which is
  git-ignored.
