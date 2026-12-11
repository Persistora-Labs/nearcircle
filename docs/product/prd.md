# NearCircle — Product Requirements Document

**Tagline:** Find your people. Near you.
**Owner:** Persistora Labs · **Status:** MVP built locally, not yet deployed · **Last updated:** 2026-12-10

Status labels used in this document:

- **Built** — implemented and covered by automated tests and/or checked by hand in a browser against the local stack.
- **Built (unverified)** — code exists but has not run against real AWS services (for example Cognito sign-in).
- **Planned** — not implemented.

---

## 1. Problem

Adults who move to a new area, change routines or simply want more offline connection have no good, free, privacy-respecting way to find people nearby who share an interest *and* are doing something soon.

- Neighborhood networks are organized around addresses and complaints, not interests.
- Event platforms charge organizers and favor formal, recurring groups.
- Group chats are invisible to anyone not already inside them.
- Friend-finding apps borrow dating mechanics (swiping, profiles-as-products) and usually expose more location than people realize.

## 2. Vision and positioning

NearCircle is a free, global, location-aware community for meeting people close by — pickup games, hikes, coding nights, parents' coffee mornings — and the circles that form around them.

Three product principles separate it from the alternatives:

1. **Doing over scrolling.** The home screen leads with *activities you can join this week*; the feed is second.
2. **Private by design.** No one ever sees your coordinates, movements or exact distance. People discovery is opt-in on both sides.
3. **Free and honest.** No paid tiers for organizers, no sale of location data, no fake users or engagement.

## 3. Users

| Persona | Situation | What they need from NearCircle |
| --- | --- | --- |
| **The newcomer** (25–40, just relocated to Cary for an RTP job) | Knows no one; evenings and weekends are empty. | Low-pressure, interest-based things to show up to this week, close by. |
| **The organizer** (runs a weekly badminton or board-game night) | Uses a group chat plus word of mouth; struggles to reach new people. | A free place to post a recurring meetup, cap spots, and keep discussion in one place. |
| **The parent** | Wants local parent contacts, but is wary of exposing family details. | Private circles with approval, moderators and clear rules. |
| **The professional** | Wants local founders/engineers to meet in person. | Interest circles and activities across a metro area. |

**Out of scope:** people under 18. The app is adults-only; onboarding checks date of birth and stores only the outcome.

## 4. Launch market

The Research Triangle, North Carolina: **Cary, Morrisville, Raleigh, Durham, Apex and Research Triangle Park**.

Why this market:

- It is dense with transplants (tech, pharma and university employers).
- There is an active sports/outdoors and South Asian community culture: badminton, cricket, pickleball, hiking.
- Distances are short enough that the 5–25 mi radii make sense.

The product is global from day one (any city/ZIP, km or mi), but marketing, seeding of real organizers and city landing pages focus on the Triangle first. See [launch & growth plan](../growth/launch-plan.md).

## 5. Goals and metrics

**North-star metric:** *weekly activities that reach ≥ 2 participants* (people actually meeting).

| Goal | Metric | Target 90 days after launch (assumption, to be revisited) |
| --- | --- | --- |
| People meet | Activities with ≥ 2 participants / week | 50 in the Triangle |
| Retention | Week-4 retention of onboarded accounts | ≥ 25 % |
| Supply | Distinct organizers with ≥ 2 activities / month | 40 |
| Safety | Median time to first moderator action on a report | < 24 h |
| Privacy | Location-related privacy incidents | 0 |
| Cost | AWS spend / month | ≤ $50 |

**Non-goals for the MVP:** direct messaging, paid features, ads, native mobile apps, AI-generated content or recommendations.

## 6. Functional requirements

### 6.1 Accounts and onboarding

| Requirement | Status |
| --- | --- |
| Sign in with Google, Apple or email (Amazon Cognito managed login, Authorization Code + PKCE) | Built (unverified) |
| Development sign-in (any email, local only; refused by config in staging/production) | Built |
| 18+ gate on date of birth; only the outcome is stored | Built |
| Username (3–24 chars, availability check, reserved names), display name, bio, avatar | Built |
| Interests (1–15 from a fixed catalogue) | Built |
| Optional area: approximate device location (rounded on device) or a city picker | Built |
| Privacy choices at onboarding: discoverable (off by default), distance unit | Built |
| Account deletion (immediate removal of content and identity; username held 30 days) | Built |
| Data export (JSON download) | Built |
| Referral attribution (`?ref=<username>` recorded at first sign-in) | Built |

### 6.2 Discovery and feeds

| Requirement | Status |
| --- | --- |
| Radius choices 1/5/10/25/50/100 mi (2–150 km) and Global | Built |
| Feeds: Nearby, Following, For you (interest), Trending, Global; cursor pagination | Built |
| "Happening near you" activity rail | Built |
| People near you: opt-in on both sides, capped at 25 mi, ranked by shared interests | Built |
| Search across activities, circles, people and #hashtags (deterministic token index, no paid AI) | Built |
| City landing pages (`/city/<place>`) for SEO and sharing | Built |
| Interest landing pages (`/i/<interest>`, by city, near me or worldwide) | Built |

### 6.3 Activities

Requirements: title, date/time, duration, meeting point, category and topics, participant limit, details.

| Requirement | Status |
| --- | --- |
| Create with default location = organizer's ~5 km area (never their own cell) | Built |
| Join/leave, participant limit, "Who's going", discussion | Built |
| Organizer cancel; ended activities drop out of discovery (end time, or start + 3 h) and move to "Past" | Built |
| Recurring activities | Planned |

### 6.4 Posts

| Requirement | Status |
| --- | --- |
| Text up to 2,000 chars, up to 4 images (metadata stripped on device and server) | Built |
| Hashtags, reactions, comments, saves, share links | Built |
| Optional "Show in Nearby" (area + rough distance) or followers/profile only | Built |

### 6.5 Circles

| Requirement | Status |
| --- | --- |
| Public or private (request + approval) circles, placed in an area or global | Built |
| Owner/moderator roles, member removal, rules, edit description | Built |
| Circle posts and activities | Built |

### 6.6 Safety

| Requirement | Status |
| --- | --- |
| Follow, block (two-way invisibility), report with reasons | Built |
| Auto-hide after 3 distinct reporters, pending human review | Built |
| Moderation queue (dismiss, restore, remove, suspend) and emergency takedown | Built |
| Audit log of moderation and account actions (IPs stored only as salted hashes) | Built |
| Per-account and per-IP rate limits; stricter for accounts under 24 h old | Built |
| Community guidelines, terms, privacy policy | Drafts (need legal review) |

### 6.7 Platform

| Requirement | Status |
| --- | --- |
| Mobile-first PWA, installable, light/dark themes, skeleton loading, infinite scroll, optimistic updates | Built |
| WCAG 2.2 AA intent: labels, focus states, skip link, contrast tokens, reduced motion | Built (no formal audit yet) |
| Notifications (in-app): joins, comments, follows, circle requests | Built |
| Email notifications (SES) | Planned |
| Direct messaging | Planned (post-MVP) |

## 7. Non-functional requirements

- **Privacy**
  - No GPS coordinates are stored.
  - The client rounds the device position to a ~1 km cell before sending it.
  - Displayed distances are buckets ("Within 5 mi") with a floor for area-based content.
  - Location is never sold or shared with advertisers.
- **Security:** follows the OWASP ASVS L1 baseline. See the [threat model](../security/threat-model.md).
- **Performance**
  - p95 API latency < 300 ms for feed reads at launch scale.
  - Main JS bundle < 130 kB gzip. Currently ~119 kB gzip; budget tracked in CI later.
- **Availability:** 99.9 % monthly is the target. All managed services are serverless and multi-AZ by default.
- **Cost:** ≤ $50/month until roughly 10k monthly active users. See the [cost estimate](../operations/cost-estimate.md).
- **Operability:** one developer plus AI agents, so there are no always-on servers. Infrastructure is Terraform; deploys go through GitHub Actions with OIDC.

## 8. Risks

| Risk | Mitigation |
| --- | --- |
| Empty-room problem at launch | Launch in one metro; recruit real organizers of existing groups; city pages; referral links. **No fake users or activity.** |
| Location misuse (stalking, trilateration) | Cell snapping, distance buckets with floors, opt-in discovery, blocks, no exact times-at-place. |
| Harassment and spam | 18+, rate limits, new-account friction, reports with auto-hide, moderation queue. |
| Domain not owned | `nearcircle.com` currently appears to be listed for sale — must be acquired or another domain chosen before launch. |
| Single maintainer | Managed services, runbooks, infrastructure as code, small dependency surface. |

## 9. Assumptions

These are recorded instead of asking, per the brief; revisit any of them.

1. Web/PWA first; native apps are deferred until retention is proven.
2. English only at launch; strings are centralized enough to localize later.
3. Direct messaging is deferred: it is the highest-risk surface for harassment and needs moderation tooling first.
4. Recommendations are rule-based (shared interests, distance, recency, engagement) to stay deterministic, explainable and free.
5. AWS region `us-east-1` for everything at launch.
