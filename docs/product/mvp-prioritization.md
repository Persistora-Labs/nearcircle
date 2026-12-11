# MVP prioritization

Method: MoSCoW, where each item is weighed on value to the north-star metric (activities that reach ≥ 2 participants), risk reduction (privacy and safety) and cost to build and run. The status column reflects the repository today.

## Must have (launch blockers)

| Item | Why | Status |
| --- | --- | --- |
| Sign-in (Google / Apple / email) with 18+ gate | Identity and age policy | Built; Cognito path unverified against AWS |
| Onboarding: username, interests, optional area | Personalization without precise location | Built |
| Activities: create, join/leave, limit, discussion, cancel | The core loop | Built |
| Nearby / Following / Global feeds with posts | Reasons to return between activities | Built |
| Circles (public + private with approval) | Retention: activities recur inside circles | Built |
| Privacy model: cell snapping, distance buckets, opt-in discovery | Non-negotiable trust promise | Built |
| Block, report, moderation queue, emergency takedown | Safety before scale | Built |
| Account deletion + data export | Legal baseline (GDPR/CCPA-style rights) | Built |
| Legal drafts reviewed by counsel | Cannot launch without | Drafts only — **needs a lawyer** |
| Production infrastructure, monitoring, budget alarms | Run it safely at ≤ $50/month | Terraform written, **not applied** |
| Domain secured (`nearcircle.com` or alternative) | Brand, OAuth redirect URIs, email | **Not owned** (appears listed for sale) |

## Should have (first 4–6 weeks after launch)

| Item | Why |
| --- | --- |
| Email notifications (SES) for joins, approvals, reminders | Activities need reminders to reach ≥ 2 participants |
| Recurring activities and waitlists | Top organizer needs |
| Open Graph images per activity and circle | Share links are the main acquisition channel |
| Admin metrics page (activities with ≥ 2 participants, retention) | Measure the north star without third-party analytics |
| Circle-level moderators acting on reports in their circle | Moderation load sharing |

## Could have

- Calendar export (.ics) for joined activities.
- Saved searches and "notify me about badminton within 10 mi".
- Verified organizer badge (manual).
- Multi-language UI.

## Won't have in the MVP (explicitly deferred)

| Item | Reason |
| --- | --- |
| Direct messages | Highest-risk harassment surface; needs reporting, rate limits and moderation tools first. Activity and circle discussions cover coordination. |
| Native iOS/Android apps | The PWA covers install and offline; revisit once retention is proven. |
| Paid tiers, ads | Contradicts the free promise; not needed at the ≤ $50/month cost profile. |
| AI recommendations / moderation | Must stay deterministic and free; rules-based ranking first. |
| Live location sharing, check-ins, maps with pins | Directly conflicts with the privacy model. |
