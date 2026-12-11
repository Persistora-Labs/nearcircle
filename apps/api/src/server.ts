import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createApp } from './app';
import { loadConfig } from './config';
import { localDeps } from './deps';
import { localMediaServer } from './modules/media';

/** Local development server: http://localhost:8787 (data in .data/, never committed). */
const dataDir = resolve(process.env.DATA_DIR ?? '../../.data');
mkdirSync(dataDir, { recursive: true });

/**
 * Keep local sessions and cursors valid across restarts (tsx watch reloads on every save):
 * generate random local-only secrets once and keep them next to the local data.
 */
function localSecrets(): Record<string, string> {
  const file = join(dataDir, 'local-secrets.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
  const secrets = { DEV_JWT_SECRET: randomBytes(32).toString('hex'), CURSOR_SECRET: randomBytes(32).toString('hex') };
  writeFileSync(file, JSON.stringify(secrets, null, 2));
  return secrets;
}
const stage = process.env.STAGE ?? 'local';
const config = loadConfig({ ...(stage === 'local' ? localSecrets() : {}), ...process.env, STAGE: stage });
const deps = localDeps(config, dataDir);

const root = new Hono();
root.route('/', localMediaServer(deps));
root.route(
  '/',
  createApp(deps, {
    getIp: (c) => {
      const env = (c as { env?: { incoming?: { socket?: { remoteAddress?: string } } } }).env;
      return env?.incoming?.socket?.remoteAddress ?? 'local';
    },
  }),
);

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: root.fetch, port }, () => {
  console.log(`NearCircle API (local, ${deps.table.size} items) on http://localhost:${port}`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    deps.table.flush();
    process.exit(0);
  });
}
