# Roadmap

Dates are not promised; each phase starts when the previous phase's exit criteria are met.

## Phase 0 — Foundation ✅ (local)

- Monorepo, shared schemas, API modules, web PWA, tests, docs, Terraform (written, not applied), CI.
- Exit: full product runs locally; 47 API integration tests pass; production build passes; flows checked in a browser.

## Phase 1 — Staging (needs owner decisions)

1. Decide the domain: acquire `nearcircle.com` or choose another.
2. Decide where to run: dedicated AWS accounts per environment (recommended), or an SCP change.
3. With approval, apply `envs/account`: budget, anomaly detection, GitHub OIDC.
4. With approval, apply `envs/staging`.
5. Configure the Google and Apple identity providers.
6. Run the deploy workflow to staging.
7. Verify in staging:
   - Cognito sign-in (Google / Apple / email);
   - DynamoDB adapter;
   - media upload through CloudFront;
   - CSP and security headers;
   - alarms;
   - the load test (p95 < 300 ms at 100 req/s);
   - a PITR restore drill.

Exit: everything above verified, with the evidence recorded in the repo.

## Phase 2 — Private beta in the Triangle

- Legal review of the terms, privacy policy and guidelines; set up support/privacy/safety mailboxes.
- Production apply and deploy, with approval.
- Invite 20–40 real organizers of existing groups in Cary, Morrisville, Raleigh, Durham, Apex and RTP. Their real recurring activities are the launch content.
- Ship the "should have" items: email reminders (SES), recurring activities, Open Graph share images, and an admin metrics page.

Exit: ≥ 20 activities/week reaching ≥ 2 participants, and week-4 retention ≥ 20 %.

## Phase 3 — Public launch (Triangle)

- City pages and referral links in organizer outreach; local partnerships (rec centers, libraries, universities).
- Circle-moderator tools, waitlists, co-hosts.
- Decide on Cognito tier vs. first-party auth before 10k MAU.

## Phase 4 — Expand

- Second and third metros, chosen by organic sign-ups visible in city analytics.
- Following-feed fan-out on write, sharded global streams, thumbnails (see [scaling plan](docs/architecture/scaling-plan.md)).
- Direct messages, only with reporting, rate limits and a safety review in place.
- Native app wrappers if PWA limits (push on iOS, background) hurt retention.
