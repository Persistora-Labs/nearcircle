# ADR 0001 — TypeScript monorepo with shared schemas

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

- One developer working with AI agents builds and runs the product.
- The web app and the API must agree on validation rules: usernames, limits, interests, radius choices.
- Duplicated rules drift.

## Decision

- Use a single npm-workspaces monorepo in strict TypeScript, with three packages:
  - `packages/shared`: Zod schemas, constants and geo helpers.
  - `apps/api`: Hono.
  - `apps/web`: React + Vite.
- The API validates every input with the same Zod schema the web form uses.

## Consequences

- One language, one toolchain, one test runner (Vitest), and one place to change a rule.
- The web bundle includes Zod (~50 kB gzip of the main chunk). Acceptable now; it can be trimmed later by importing only the schemas the web app needs.
- Native mobile apps, if built later, can reuse the schemas: in React Native directly, or as JSON Schema generated from Zod.
