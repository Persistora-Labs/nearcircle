/**
 * Grant or revoke the admin (moderator) role on the LOCAL development store.
 *
 *   npm run grant-admin -w @nearcircle/api -- <username> [--revoke]
 *
 * Stop the local API first (it keeps the store in memory and writes it on exit).
 * For staging/production see docs/runbooks/moderation.md — role changes there are a manual,
 * audited operation that needs explicit approval.
 */
import { resolve } from 'node:path';
import { loadConfig } from './config';
import { localDeps } from './deps';
import { keys } from './store/keys';

if ((process.env.STAGE ?? 'local') !== 'local') {
  console.error(`Refusing to run: STAGE is "${process.env.STAGE}". This script is for local development data only.`);
  process.exit(1);
}
const config = loadConfig({ ...process.env, STAGE: 'local' });
if (config.stage !== 'local') {
  console.error('grant-admin only works on local data.');
  process.exit(1);
}
const username = process.argv[2]?.toLowerCase();
if (!username) {
  console.error('Usage: npm run grant-admin -w @nearcircle/api -- <username> [--revoke]');
  process.exit(1);
}
const deps = localDeps(config, resolve(process.env.DATA_DIR ?? '../../.data'));
const ref = await deps.table.get(keys.username(username));
if (!ref?.uid) {
  console.error(`No account named @${username}`);
  process.exit(1);
}
const role = process.argv.includes('--revoke') ? 'user' : 'admin';
await deps.table.update(keys.user(String(ref.uid)), { set: { role } });
deps.table.flush();
console.log(`@${username} is now ${role === 'admin' ? 'an admin' : 'a regular user'}.`);
