# Runbook — incident response

**Severity levels**

| Level | Meaning |
| --- | --- |
| SEV1 | Data exposure, location privacy breach, or full outage |
| SEV2 | Major feature down, or safety tooling down |
| SEV3 | Degraded |

1. **Detect.** CloudWatch alarm email (Lambda errors/throttles/latency, API 5xx, DynamoDB throttles), a budget/anomaly alert, or a member report.
2. **Stabilize.** Act first, investigate second:
   - Bad deploy: [roll back the API alias](deploy-and-rollback.md).
   - Abuse or cost spike:
     - lower API Gateway stage throttling, or set Lambda reserved concurrency (to 0 to take the API offline);
     - suspend the abusing accounts.
   - Harmful content: [emergency takedown](moderation.md).
3. **Communicate.** For SEV1/SEV2 post a short status note in the app or on social channels. If personal data may be exposed, involve the owner immediately; notification deadlines (e.g. 72 h under GDPR) may apply.
4. **Investigate.** Use CloudWatch Logs Insights on the API log group by `requestId`, path and time; API Gateway access logs; the audit log.
5. **Close.** Write a blameless review (timeline, impact, root cause, follow-ups) and open the follow-ups as issues.

Never delete logs, audit entries or backups during an incident.
