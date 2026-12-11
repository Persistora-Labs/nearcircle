# Runbook — account deletion and data-subject requests

## Self-service

Settings → Data offers two actions:

- **Download my data.** `GET /v1/me/export` returns JSON with profile, account data, following/followers, blocks, saved posts, notifications, posts, comments, activities organized and joined, circles and reactions. It is limited to 3 per day.
- **Delete account.** `DELETE /v1/me` requires typing the username. It deletes the account immediately:
  - profile, private data, posts, reactions, saves, follows, blocks, notifications and search tokens are removed;
  - comment bodies are erased;
  - activities the member organized are cancelled and leave discovery; joined activities are left;
  - circle ownership passes to a moderator or the longest-standing member;
  - media files are deleted;
  - the Cognito identity is deleted.

**What is kept after deletion:**

- **Username:** held for 30 days and then released, to prevent impersonation.
- **Aggregate counters**, such as reaction counts on other people's posts.
- **Audit-log entries:** moderation and security records. They reference the user id, not the email; IPs are salted hashes. They are kept for their retention period (TTL).
- **Reports filed by others about this account:** kept for safety review.
- **PITR backups:** age out within 35 days.

## Requests by email

Applies to members who can't sign in (e.g. lost access to their Google account).

1. Verify control of the account's email address by replying from it. Never act on a request from a different address.
2. Delete through a reviewed admin script that calls the same deletion code path. Do not delete items by hand. **Production data requires owner approval.**
3. Reply confirming completion. Record the date and request type in the DSR log; do not record the content.

## Deadlines

Respond within 30 days. Counsel must confirm GDPR/UK GDPR/CCPA-style timelines before launch.
