#!/usr/bin/env node
/**
 * Read-path load test: nearby feed, activities rail, global feed and search, with a mix of users.
 *
 *   npm run load                                   # local API on :8787 with seeded dev data
 *   BASE=https://api.staging.example TOKENS=t1,t2 DURATION=60 CONCURRENCY=20 npm run load
 *
 * Against a deployed environment you must pass TOKENS (Cognito access tokens of test accounts);
 * development sign-in only exists locally. Running this against staging or production generates
 * real AWS charges and load — get the owner's approval first.
 */
const BASE = (process.env.BASE ?? 'http://localhost:8787').replace(/\/$/, '');
const DURATION = Number(process.env.DURATION ?? 20);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 10);
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE);
const DEV_EMAILS = (process.env.EMAILS ?? 'sample-priya@example.test,sample-marcus@example.test,sample-lena@example.test').split(',');

async function tokens() {
  if (process.env.TOKENS) return process.env.TOKENS.split(',');
  if (!local) throw new Error('TOKENS is required for non-local targets');
  const out = [];
  for (const email of DEV_EMAILS) {
    const res = await fetch(`${BASE}/v1/auth/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    if (!res.ok) throw new Error(`dev login failed for ${email}: ${res.status} ${await res.text()}`);
    out.push((await res.json()).token);
  }
  return out;
}

const SCENARIOS = [
  { name: 'feed nearby 10mi', weight: 4, path: '/v1/feed?type=nearby&radius=10&unit=mi' },
  { name: 'activities nearby 25mi', weight: 3, path: '/v1/activities/nearby?radius=25&unit=mi' },
  { name: 'feed global', weight: 2, path: '/v1/feed?type=global' },
  { name: 'feed interest 25mi', weight: 1, path: '/v1/feed?type=interest&radius=25&unit=mi' },
];
const bag = SCENARIOS.flatMap((s) => Array(s.weight).fill(s));

function pct(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function main() {
  const toks = await tokens();
  const stats = new Map(SCENARIOS.map((s) => [s.name, { lat: [], errors: 0, statuses: {} }]));
  const deadline = Date.now() + DURATION * 1000;
  let i = 0;

  async function worker(w) {
    while (Date.now() < deadline) {
      const s = bag[i++ % bag.length];
      const token = toks[(w + i) % toks.length];
      const t0 = performance.now();
      let status = 0;
      try {
        const res = await fetch(BASE + s.path, { headers: { authorization: `Bearer ${token}` } });
        status = res.status;
        await res.arrayBuffer();
      } catch {
        status = -1;
      }
      const st = stats.get(s.name);
      st.lat.push(performance.now() - t0);
      st.statuses[status] = (st.statuses[status] ?? 0) + 1;
      if (status !== 200) st.errors++;
    }
  }

  const started = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, w) => worker(w)));
  const secs = (performance.now() - started) / 1000;

  let total = 0;
  let errors = 0;
  const rows = [];
  for (const [name, st] of stats) {
    const sorted = st.lat.sort((a, b) => a - b);
    total += sorted.length;
    errors += st.errors;
    rows.push({
      scenario: name,
      requests: sorted.length,
      'p50 ms': +pct(sorted, 50).toFixed(1),
      'p95 ms': +pct(sorted, 95).toFixed(1),
      'p99 ms': +pct(sorted, 99).toFixed(1),
      errors: st.errors,
      statuses: JSON.stringify(st.statuses),
    });
  }
  console.log(`target=${BASE} duration=${secs.toFixed(1)}s concurrency=${CONCURRENCY} users=${toks.length}`);
  console.table(rows);
  console.log(`total=${total} throughput=${(total / secs).toFixed(1)} req/s errors=${errors}`);
  if (errors > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
