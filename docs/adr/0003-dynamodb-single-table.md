# ADR 0003 — DynamoDB single-table design behind a `Table` interface

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

- Access patterns are known: feeds by area, by author, by circle and global; membership lists; notifications; reports.
- The product needs predictable latency at any scale and pay-per-request pricing.
- Relational joins are not needed if items are shaped for the reads.

## Decision

- Use one table with `pk`/`sk` and five overloaded GSIs:
  - `gsi1`: fine geo
  - `gsi2`: coarse geo
  - `gsi3`: per-user lists
  - `gsi4`: global streams and queues
  - `gsi5`: per-circle lists
- Cross-item invariants use transactions, for example a join plus a participant count under a capacity condition.
- Expiring data uses TTL: rate-limit windows, idempotency records, username holds.
- All modules use a small `Table` interface (get, put, update, delete, query, batch, transact). It has two implementations:
  - `DynamoTable`, for AWS;
  - `MemoryTable`, for local development and tests. It has the same condition, transaction, GSI and TTL semantics.

## Consequences

- **Benefits:** fast, cheap reads with no connection management, and the full test suite runs in-process in seconds.
- **Costs:**
  - New access patterns need deliberate key design.
  - Ad-hoc analytics need an export (e.g. DynamoDB export to S3 + Athena) rather than SQL on the live table.
  - Index maintenance spread over multiple transactions (search tokens) is not atomic across chunks.
- **Open risk:** `MemoryTable` fidelity is the foundation of the test suite, so `DynamoTable` must be exercised against real DynamoDB in staging before launch.

Details: [data model](../architecture/data-model.md).
