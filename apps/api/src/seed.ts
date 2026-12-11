/**
 * LOCAL DEVELOPMENT SEED DATA — never run against staging or production.
 *
 *   npm run seed            # refuses if .data/db.json already has data
 *   npm run seed -- --reset # wipes .data/ first
 *
 * Every seeded account is clearly marked: display names start with "Sample ·", bios and
 * descriptions start with "[Dev sample]", and emails use the reserved example.test domain.
 * Data is created through the real HTTP API (in-process), so it exercises the same validation,
 * privacy and rate-limit paths as real use.
 */
import { CONTENT_CELL_PRECISION, placeById, snapToCell } from '@nearcircle/shared';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app';
import { loadConfig } from './config';
import { localDeps } from './deps';
import { issueDevToken } from './lib/auth';

if ((process.env.STAGE ?? 'local') !== 'local') {
  console.error(`Refusing to run: STAGE is "${process.env.STAGE}". This script is for local development data only.`);
  process.exit(1);
}
const config = loadConfig({ ...process.env, STAGE: 'local' });
if (config.stage !== 'local') {
  console.error(`Refusing to seed: STAGE is "${config.stage}". Seed data is for local development only.`);
  process.exit(1);
}
const dataDir = resolve(process.env.DATA_DIR ?? '../../.data');
if (process.argv.includes('--reset')) rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });
if (existsSync(resolve(dataDir, 'db.json')) && !process.argv.includes('--reset')) {
  console.error('Local data already exists. Run `npm run seed -- --reset` to start fresh.');
  process.exit(1);
}

const deps = localDeps(config, dataDir);
let ip = 0;
const app = createApp(deps, { getIp: () => `127.0.0.${(ip++ % 200) + 1}` });

const MARK = '[Dev sample]';
const cell = (placeId: string) => snapToCell(placeById.get(placeId)!, CONTENT_CELL_PRECISION).cell;
const area = (placeId: string) => {
  const p = placeById.get(placeId)!;
  return { cell: cell(placeId), areaLabel: `${p.name}, ${p.region}` };
};

async function call<T = any>(method: string, path: string, token: string, body?: unknown): Promise<T> {
  const res = await app.request(`/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as T;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const PEOPLE = [
  { username: 'sample.priya', name: 'Priya', place: 'us-nc-cary', interests: ['badminton', 'cricket', 'tech', 'food'], bio: 'Product designer, weekend badminton, always hunting for the best dosa.' },
  { username: 'sample.marcus', name: 'Marcus', place: 'us-nc-raleigh', interests: ['running', 'hiking', 'startups'], bio: 'Founder, trail runner, coffee snob.' },
  { username: 'sample.lena', name: 'Lena', place: 'us-nc-durham', interests: ['board-games', 'books', 'volunteering'], bio: 'Board game nights and book swaps.' },
  { username: 'sample.arjun', name: 'Arjun', place: 'us-nc-morrisville', interests: ['cricket', 'tech', 'fitness'], bio: 'Software engineer in RTP. Cricket on Sundays.' },
  { username: 'sample.sofia', name: 'Sofia', place: 'us-nc-apex', interests: ['parents', 'yoga', 'food'], bio: 'New to Apex with two kids and a dog.' },
  { username: 'sample.james', name: 'James', place: 'us-nc-rtp', interests: ['cycling', 'photography', 'tech'], bio: 'Weekend rides and street photography.' },
] as const;

const days = (n: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

async function main() {
  const valid = new Set((await import('@nearcircle/shared')).INTEREST_IDS as string[]);
  const users: Record<string, { token: string; id: string }> = {};
  for (const p of PEOPLE) {
    const token = await issueDevToken(config, `${p.username.replace('.', '-')}@example.test`);
    await call('POST', '/session', token, {});
    const { me } = await call('POST', '/me/onboarding', token, {
      username: p.username,
      displayName: `Sample · ${p.name}`,
      birthDate: '1990-01-01',
      bio: `${MARK} ${p.bio}`,
      interests: p.interests.filter((i) => valid.has(i)),
      location: area(p.place),
      settings: { discoverable: true, profileVisibility: 'public' },
      acceptTerms: true,
    });
    users[p.username] = { token, id: me.id };
  }
  const u = (name: (typeof PEOPLE)[number]['username']) => users[name]!;

  const circles = {
    pickleball: (await call('POST', '/circles', u('sample.priya').token, { name: 'Cary Racket Sports', description: `${MARK} Badminton, pickleball and tennis meetups around Cary. All levels.`, visibility: 'public', interests: ['badminton'], rules: ['Be kind and patient with beginners.', 'Meet at public courts.'], location: 'area' })).circle,
    founders: (await call('POST', '/circles', u('sample.marcus').token, { name: 'Triangle Founders', description: `${MARK} Early-stage founders and builders in the Research Triangle.`, visibility: 'public', interests: ['startups', 'tech'], rules: ['No cold pitching in posts.'], location: 'area' })).circle,
    parents: (await call('POST', '/circles', u('sample.sofia').token, { name: 'Apex Parents Coffee', description: `${MARK} A private circle for parents in Apex to swap tips and plan playdates.`, visibility: 'private', interests: ['parents'], rules: ['Never post children’s photos or names.'], location: 'area' })).circle,
  };
  for (const name of ['sample.arjun', 'sample.james'] as const) await call('POST', `/circles/${circles.pickleball.id}/join`, u(name).token);
  for (const name of ['sample.arjun', 'sample.james', 'sample.lena'] as const) await call('POST', `/circles/${circles.founders.id}/join`, u(name).token);
  await call('POST', `/circles/${circles.parents.id}/join`, u('sample.lena').token); // pending request

  const acts = [
    { by: 'sample.priya', title: 'Saturday doubles badminton', category: 'sports', place: 'us-nc-cary', venue: 'Cary Tennis Park', start: days(2, 9), hours: 2, max: 8, interests: ['badminton'], circleId: circles.pickleball.id },
    { by: 'sample.marcus', title: 'Umstead trail run (easy 5 mi)', category: 'outdoors', place: 'us-nc-raleigh', venue: 'Umstead State Park — Reedy Creek lot', start: days(3, 8), hours: 2, max: 12, interests: ['running', 'hiking'] },
    { by: 'sample.lena', title: 'Board game night', category: 'games', place: 'us-nc-durham', venue: 'Durham public library, community room', start: days(1, 18), hours: 3, max: 10, interests: ['board-games'] },
    { by: 'sample.arjun', title: 'Sunday tape-ball cricket', category: 'sports', place: 'us-nc-morrisville', venue: 'Church Street Park', start: days(4, 15), hours: 3, max: 22, interests: ['cricket'] },
    { by: 'sample.marcus', title: 'Founders coffee: show what you’re building', category: 'startups', place: 'us-nc-raleigh', venue: 'Downtown Raleigh café (details in discussion)', start: days(5, 8), hours: 1, max: 15, interests: ['startups'], circleId: circles.founders.id },
    { by: 'sample.james', title: 'Golden-hour photo walk', category: 'culture', place: 'us-nc-rtp', venue: 'Frontier RTP', start: days(2, 17), hours: 2, max: 10, interests: ['photography'] },
  ] as const;
  const created: Array<{ id: string }> = [];
  for (const a of acts) {
    const { activity } = await call('POST', '/activities', u(a.by).token, {
      title: a.title,
      description: `${MARK} Sample activity for local development.`,
      category: a.category,
      interests: a.interests.filter((i) => valid.has(i)),
      startsAt: a.start,
      endsAt: new Date(Date.parse(a.start) + a.hours * 3600_000).toISOString(),
      venueName: a.venue,
      location: area(a.place),
      maxParticipants: a.max,
      ...('circleId' in a ? { circleId: a.circleId } : {}),
    });
    created.push(activity);
  }
  await call('POST', `/activities/${created[0]!.id}/join`, u('sample.arjun').token);
  await call('POST', `/activities/${created[0]!.id}/join`, u('sample.james').token);
  await call('POST', `/activities/${created[2]!.id}/join`, u('sample.priya').token);
  await call('POST', `/activities/${created[1]!.id}/join`, u('sample.james').token);
  await call('POST', `/activities/${created[2]!.id}/comments`, u('sample.priya').token, { body: `${MARK} Can I bring a friend who’s never played Catan?` });
  await call('POST', `/activities/${created[2]!.id}/comments`, u('sample.lena').token, { body: `${MARK} Absolutely, we’ll teach!` });

  const posts = [
    { by: 'sample.sofia', body: `${MARK} Just moved to Apex. Any recommendations for a family-friendly pediatric dentist? #apex #newinTown` },
    { by: 'sample.arjun', body: `${MARK} Looking for two more players for Sunday cricket in Morrisville. Beginners welcome! #cricket #morrisville` },
    { by: 'sample.james', body: `${MARK} Sunset over Jordan Lake last night was unreal. #photography #triangle` },
    { by: 'sample.lena', body: `${MARK} Starting a little free library swap — drop off a book, take a book. #books #durham` },
    { by: 'sample.priya', body: `${MARK} Best South Indian breakfast in Cary? Asking for a very hungry friend. #food #cary` },
  ] as const;
  const postIds: string[] = [];
  for (const p of posts) postIds.push((await call('POST', '/posts', u(p.by).token, { body: p.body })).post.id);
  await call('POST', '/posts', u('sample.marcus').token, { body: `${MARK} Demo day recap thread — drop your launch links below. #startups`, circleId: circles.founders.id });
  await call('PUT', `/posts/${postIds[0]}/reaction`, u('sample.priya').token, { type: 'love' });
  await call('PUT', `/posts/${postIds[0]}/reaction`, u('sample.lena').token, { type: 'like' });
  await call('PUT', `/posts/${postIds[2]}/reaction`, u('sample.marcus').token, { type: 'wow' });
  await call('PUT', `/posts/${postIds[2]}/reaction`, u('sample.priya').token, { type: 'love' });
  await call('PUT', `/posts/${postIds[2]}/reaction`, u('sample.arjun').token, { type: 'like' });
  await call('POST', `/posts/${postIds[4]}/comments`, u('sample.arjun').token, { body: `${MARK} Try the place near the library — the ghee roast is great.` });
  await call('POST', `/posts/${postIds[0]}/comments`, u('sample.lena').token, { body: `${MARK} Welcome to the area!` });

  await call('POST', `/users/${u('sample.priya').id}/follow`, u('sample.arjun').token);
  await call('POST', `/users/${u('sample.marcus').id}/follow`, u('sample.james').token);
  await call('POST', `/users/${u('sample.lena').id}/follow`, u('sample.priya').token);

  deps.table.flush();
  console.log(`Seeded ${PEOPLE.length} sample accounts, ${created.length} activities, ${posts.length + 1} posts and 3 circles into ${dataDir}`);
  console.log('Sign in locally as any sample account with its email, e.g. sample-priya@example.test');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
