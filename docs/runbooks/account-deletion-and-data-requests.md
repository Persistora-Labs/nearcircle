# Runbook — account deletion and data-subject requests

## Self-service

Settings → Data offers two actions:

- **Download my data.** `GET /v1/me/export` returns JSON with profile, account data, following/followers, blocks, saved posts, notifications, posts, comments, activities organized and joined, circles and reactions. It is limited to 3 per day.
- **Delete account.** `DELETE /v1/me` requires typing the username. The account disappears at once (sign-in, profile, content and search all treat it as gone); its data is removed in the background, normally within a minute:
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

## How deletion runs, and recovering a stuck one

`DELETE /v1/me` first writes a **tombstone** on the profile (`status: deleted`, `purgeRequestedAt`), then sends a purge message to the SQS queue `nearcircle-<env>-account-purge`. The API function processes it. Every purge step can be repeated safely, so a failed attempt is retried automatically (10 attempts, about a minute apart) and continues where it stopped. Details: [data model, account deletion](../architecture/data-model.md#account-deletion).

While a purge is unfinished, the account is listed under `PURGES#PENDING` in index `gsi3`. The member sees nothing of this: the account is already gone for them and everyone else. Signing up again with the same Google/Apple login answers "still being deleted" until the purge finishes.

**Alarm `nearcircle-<env>-account-purge-dlq`.** After 10 failed attempts, a purge moves to the dead-letter queue. The account stays hidden, but its data is **not fully removed**, so treat this as a privacy incident with a deadline.

1. Find the cause in the function logs: CloudWatch Logs `/aws/lambda/nearcircle-<env>-api`, filter `"account purge failed"`. The log line carries the pseudonymous account id, never an email.
2. Fix the cause (deploy a fix if it is a code bug).
3. Move the messages back to the purge queue. Production needs owner approval.

   ```sh
   DLQ_URL=$(terraform -chdir=infrastructure/terraform/envs/<env> output -raw purge_dlq_url)
   DLQ_ARN=$(aws sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names QueueArn --query Attributes.QueueArn --output text)
   aws sqs start-message-move-task --source-arn "$DLQ_ARN"
   ```

4. Confirm the pending list is empty (next section).

**Pending purges with no message.** This should not happen. It can if sending to SQS failed and undoing the tombstone also failed, if a message expired from the DLQ, or if the purge ran in-process before the queue existed. List what is pending:

```sh
aws dynamodb query --table-name nearcircle-<env> --index-name gsi3 \
  --key-condition-expression "gsi3pk = :p" \
  --expression-attribute-values '{":p":{"S":"PURGES#PENDING"}}' \
  --projection-expression "id, purgeRequestedAt"
```

Anything requested more than an hour ago is stuck. Re-queue it; this is safe even if it is still in progress. Production needs owner approval.

```sh
aws sqs send-message --queue-url "$(terraform -chdir=infrastructure/terraform/envs/<env> output -raw purge_queue_url)" \
  --message-body '{"type":"account.purge","uid":"<id>"}'
```

Never edit or delete the tombstone by hand. The purge only runs on accounts that have one.

## Requests by email

Applies to members who can't sign in (e.g. lost access to their Google account).

1. Verify control of the account's email address by replying from it. Never act on a request from a different address.
2. Delete through a reviewed admin script that calls the same code path (`tombstoneAccount`, then queue the purge). Do not delete items by hand. **Production data requires owner approval.**
3. Reply confirming completion. Record the date and request type in the DSR log; do not record the content.

## Deadlines

Respond within 30 days. Counsel must confirm GDPR/UK GDPR/CCPA-style timelines before launch.
