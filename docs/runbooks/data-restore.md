# Runbook — restore data from point-in-time recovery

DynamoDB PITR keeps 35 days of continuous backups. A restore always creates a **new table**; it never overwrites the live one.

**Approval required.** Restores touch production user data. The owner must approve before starting.

1. Pick the restore time (UTC), just before the incident.
2. Restore into a new table:

   ```sh
   aws dynamodb restore-table-to-point-in-time \
     --source-table-name <table> --target-table-name <table>-restore-<yyyymmddhhmm> \
     --restore-date-time <ISO-8601 time>
   ```

3. Wait for `TableStatus = ACTIVE`, then verify item counts and spot-check the affected items.
4. Choose one option:
   - **Repair:** copy back only the affected items with a reviewed one-off script. Use this for most incidents.
   - **Cut over:** point the Lambda `TABLE_NAME` at the restored table through Terraform, then deploy. Use this for whole-table corruption only. GSIs, TTL and PITR settings must be re-enabled on the restored table first; they are not all carried over.
5. Delete the temporary table after the incident is closed. Ask for approval first, because the deletion is permanent.

**Restore drill.** Rehearse in staging once before launch and then quarterly. Record how long each step took.
