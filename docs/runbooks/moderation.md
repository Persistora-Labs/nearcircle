# Runbook — moderation and emergency takedown

## Daily queue

`/admin` lists open reports, oldest first. For each report:

| Action | Effect |
| --- | --- |
| **Dismiss** | Closes the report. If the content was auto-hidden by reports, it stays hidden until you **Restore** it. |
| **Restore** | Republishes auto-hidden content and closes this report. |
| **Remove content** | Removes the post, activity, comment or circle. The author is notified. |
| **Suspend owner** | Blocks the account from all API use and removes it from people discovery. The owner is notified. Content stays as-is; remove it separately if needed. |

Every action is written to the audit log with the moderator, the target and the reason.

**Auto-hide:** content reported by 3 distinct members is hidden until a moderator decides.

## Emergency takedown

For content that must disappear now (doxxing, credible threats, sexual content involving minors, illegal content), use **Emergency takedown** on `/admin`:

1. Enter the target type and id:
   - post: `post` + post id
   - activity: `activity` + activity id
   - circle: `circle` + circle id
   - comment: `comment` + `post:<postId>:<commentId>`
   - account: `user` + user id (suspends)
2. Give the reason. It is logged.
3. Confirm the content no longer loads signed-out and signed-in.

## Escalation

- **Imminent danger:** tell the reporter to contact local emergency services. We do not have location data that would help them; we do not have exact locations.
- **Child sexual abuse material:** do not download or forward it. Remove it immediately. Follow the legally required reporting process for the operating jurisdiction (in the US, NCMEC CyberTipline). Counsel must confirm this process before launch.
- **Law-enforcement requests:** route to the owner. Do not disclose data without legal review.

## Granting moderator / admin access

Roles are server-side flags with no API to grant them.

- **Local:** `npm run grant-admin -w @nearcircle/api -- <username>`. This refuses to run outside `STAGE=local`.
- **Staging/production:** a one-off, reviewed `UpdateItem` on the user's item (`role = admin`). The owner must explicitly approve it, and it must be recorded in the incident or ops log with who, when and why. Remove access the same way.
