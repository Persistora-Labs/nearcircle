# Runbook — deploy and roll back

## How deploys work

`.github/workflows/deploy.yml` deploys **code only**. Infrastructure changes go through Terraform, applied by a person after review (see `infrastructure/terraform/README.md`).

| Trigger | Environment | Gate |
| --- | --- | --- |
| Push to `main` (after CI passes) | staging | Skipped unless the repository variable `STAGING_AUTO_DEPLOY` is `true`; then fails fast unless the `staging` environment variable `DEPLOY_ENABLED` is `true` |
| Manual "Run workflow" with `environment: production` | production | Environment variable `DEPLOY_ENABLED` must be `true`, and GitHub environment `production` requires a reviewer's approval |

Steps the workflow runs:

1. `npm ci`, type-check, tests and build. The API bundle goes to `apps/api/dist/lambda.mjs`; the web build to `apps/web/dist`.
2. Assume the environment's deploy role through GitHub OIDC. No stored AWS keys.
3. **API.**
   1. Record the version the `live` alias points to now.
   2. `update-function-code --publish` creates a new version.
   3. Point `live` at the new version.
   4. Smoke-test `GET <api>/v1/health`. On failure, point `live` back to the recorded version and fail the job.
4. **Web.**
   1. Upload hashed `assets/` with `Cache-Control: public, max-age=31536000, immutable`.
   2. Upload `index.html`, `sw.js`, `manifest.webmanifest` and `robots.txt` with `no-cache`.
   3. Delete stale non-asset files. Old hashed assets are kept, so tabs still running the previous build can lazy-load their chunks.
   4. Invalidate those few paths in CloudFront.

The API deploys first, and API changes must stay backward compatible with the web build that is live. Web clients refresh within one navigation, because the service worker fetches navigations network-first.

## Roll back the API (about 1 minute)

```sh
aws lambda list-versions-by-function --function-name <api_function_name> \
  --query 'Versions[-5:].[Version,LastModified]' --output table
aws lambda update-alias --function-name <api_function_name> --name live --function-version <previous>
curl -fsS https://<api host>/v1/health
```

## Roll back the web app

Re-run the deploy workflow on the previous good commit ("Run workflow" → pick the commit's branch or tag). Every build is reproducible from git.

## Roll back infrastructure

Revert the Terraform change in git, then `terraform plan` → review → `terraform apply`. These need explicit approval.

**Data stores.** Never "roll back" a data store by destroying it. Restore from PITR instead (see [data restore](data-restore.md)).

## After any rollback

- Note the time, the versions involved and the reason in the incident log ([incident response](incident-response.md)).
- Open an issue for the root cause before re-deploying.
