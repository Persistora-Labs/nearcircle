# CLAUDE.md

Read [AGENTS.md](AGENTS.md) first: commands, hard rules and privacy invariants apply to Claude Code exactly as written there.

Additional notes for Claude Code:

- **Browser checks.** Start both dev servers from `.claude/launch.json`: "api" on 8787 and "web" on 5173. Sign in at http://localhost:5173 with any email (local dev sign-in).
- **Dev data.** `npm run seed -- --reset` recreates dev-only sample accounts. `sample-priya@example.test` can be made admin with `npm run grant-admin -w @nearcircle/api -- sample.priya`.
- **Before calling something done.** Run `npm run typecheck`, `npm test` and `npm run build`, and report results faithfully.
