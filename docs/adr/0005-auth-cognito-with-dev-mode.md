# ADR 0005 — Cognito for identity, with a local-only development sign-in

- **Status:** Accepted (revisit at ~8k MAU)
- **Date:** 2026-12-10

## Context

- The product needs Google, Apple and email sign-in, without storing passwords and without building auth from scratch.
- Local development must work offline, and tests need deterministic users.

## Decision

- **Deployed stages use Cognito:**
  - Authorization Code + PKCE through the hosted UI, with Google and Apple as identity providers.
  - No client secret in the browser.
  - The API verifies access tokens (RS256 via JWKS, issuer, client id, `token_use`).
- **Local and test stages use `AUTH_MODE=dev`.** The API issues HS256 tokens for any email. Configuration **refuses** dev mode when `STAGE` is staging or production.
- **Account and age data are separate from identity.** Identity is Cognito's job. The account record (username, 18+ outcome, settings) is created by the API on first session and completed at onboarding.
- **Default tier:** Cognito Lite. Both Lite and Essentials include 10k free MAU; above that, Lite is about a third of Essentials' price.

## Consequences

- No password storage in our code; MFA and email verification come from Cognito.
- **Cost:** Cognito becomes the largest cost line above ~10k MAU. The alternative is first-party OIDC (Google/Apple directly) plus SES one-time codes, which trades cost for security responsibility. Decide before 10k MAU.
- **Not yet proven:** the Cognito path has not been exercised against a real user pool. This is the first thing to verify in staging.
