# Launch and growth plan

**Principle: real people, real activities.**

We do not use:

- seeded fake accounts, bots or fabricated activities;
- purchased followers or engagement;
- automated spam;
- dark patterns in invitations.

Development sample data is labeled "[Dev sample]" and the seed script refuses to run outside local development.

## Beachhead: the Research Triangle

Launch cities are Cary, Morrisville, Raleigh, Durham, Apex and RTP. Ranked list of supply sources (organizers):

1. **Recurring pickup sports.** Badminton, pickleball, cricket, volleyball and running clubs. Today they coordinate in WhatsApp groups and want new players.
2. **Newcomer and cultural communities.** Many RTP employees are recent transplants.
3. **Tech and founder meetups** around RTP and Durham.
4. **Parents' groups.** Private circles with approval are the hook.
5. **Outdoors.** Hikes at Umstead and Lake Crabtree, plus photo walks.

**Pitch to organizers:**

- free, forever;
- set spots and see who's coming;
- one link to share in your existing chat;
- new people nearby find you;
- no one sees anyone's exact location.

## Built-in growth loops

| Loop | Mechanism | Status |
| --- | --- | --- |
| Share links | Every activity, post and circle has a public URL that renders signed-out. City pages render signed-out. | Built |
| Referral attribution | `?ref=<username>` on any link; recorded once at first sign-in (`referredBy`). Unknown or deleted usernames are ignored. | Built |
| City landing pages | `/city/<place>`: upcoming activities and posts around the city, with SEO title. | Built (18 launch and global cities) |
| Interest landing pages | `/i/<interest>?city=<place>`: upcoming activities and circles for one interest, near me / a launch city / everywhere; linked from city pages | Built |
| Open Graph images | Card previews in WhatsApp / iMessage | Planned |
| Organizer reminders | Email the organizer when someone joins; remind participants a day before | Planned (SES) |

## Measurement

There are no third-party trackers. Metrics come from our own data, aggregated in an admin view:

- activities reaching ≥ 2 participants per week;
- sign-ups by referrer;
- sign-ups by city;
- week-1 and week-4 retention.

## Channels (in order)

1. Direct outreach to organizers: in-person or a message from the founder, with their permission.
2. Organizers share their activity links in their existing groups.
3. Local partners: libraries, rec centers, coworking spaces, university clubs.
4. City pages for SEO ("things to do in Cary this week", "badminton Morrisville").
5. Later: local press and newsletters once there is a story ("X activities a week in the Triangle").
