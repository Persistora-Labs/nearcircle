import { CONTENT_CELL_PRECISION, placeById, snapToCell } from '@nearcircle/shared';
import { createApp } from '../src/app';
import { inlinePurgeQueue } from '../src/domain/purge-queue';
import { loadConfig } from '../src/config';
import type { Deps } from '../src/context';
import { devVerifier, issueDevToken } from '../src/lib/auth';
import { CursorCodec } from '../src/lib/cursor';
import { MemoryMediaStore } from '../src/lib/media';
import { keys } from '../src/store/keys';
import { MemoryTable } from '../src/store/memory';

export const cellOf = (placeId: string) => snapToCell(placeById.get(placeId)!, CONTENT_CELL_PRECISION).cell;
export const CARY = cellOf('us-nc-cary');
export const DURHAM = cellOf('us-nc-durham');
export const CHARLOTTE = cellOf('us-nc-charlotte');
export const LONDON = cellOf('gb-london');

export function setup(start = new Date('2026-12-10T15:00:00Z')) {
  const config = loadConfig({ STAGE: 'test', AUTH_MODE: 'dev', DEV_JWT_SECRET: 'test-secret-test-secret-test-secret', CURSOR_SECRET: 'cursor-secret' } as NodeJS.ProcessEnv);
  let now = start.getTime();
  const table = new MemoryTable();
  const media = new MemoryMediaStore();
  const deleted: string[] = [];
  const deps: Deps = {
    config,
    table,
    media,
    cursors: new CursorCodec(config.cursorSecret),
    identityAdmin: { deleteIdentity: async ({ subject }) => void deleted.push(subject) },
    purgeQueue: inlinePurgeQueue(() => deps),
    verifyToken: devVerifier(config.devJwtSecret!),
    now: () => new Date(now),
  };
  let ipCounter = 0;
  const app = createApp(deps, { getIp: () => `10.0.0.${ipCounter++ % 250}` });

  async function call(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const res = await app.request(path, {
      method,
      headers: {
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...opts.headers,
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json, headers: res.headers };
  }

  async function user(name: string, opts: { cell?: string; interests?: string[]; discoverable?: boolean; visibility?: 'public' | 'members' | 'private' } = {}) {
    const token = await issueDevToken(config, `${name}@example.test`);
    const session = await call('POST', '/v1/session', { token });
    if (session.status >= 300) throw new Error(`session failed: ${JSON.stringify(session.body)}`);
    const onboard = await call('POST', '/v1/me/onboarding', {
      token,
      body: {
        username: name,
        displayName: name[0]!.toUpperCase() + name.slice(1),
        birthDate: '1990-05-05',
        interests: opts.interests ?? ['badminton', 'hiking', 'tech'],
        location: { cell: opts.cell ?? CARY, areaLabel: 'Cary, NC' },
        settings: { discoverable: opts.discoverable ?? true, profileVisibility: opts.visibility ?? 'members' },
        acceptTerms: true,
      },
    });
    if (onboard.status !== 200) throw new Error(`onboarding failed: ${JSON.stringify(onboard.body)}`);
    return { token, id: onboard.body.me.id as string, username: name };
  }

  async function makeAdmin(uid: string) {
    await table.update(keys.user(uid), { set: { role: 'admin' } });
  }

  return {
    app,
    deps,
    table,
    media,
    config,
    deleted,
    call,
    user,
    makeAdmin,
    advance: (ms: number) => {
      now += ms;
    },
    nowIso: () => new Date(now).toISOString(),
  };
}

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

export function activityBody(nowIso: string, overrides: Record<string, unknown> = {}) {
  const start = new Date(Date.parse(nowIso) + 2 * DAY).toISOString();
  return {
    title: 'Saturday doubles badminton',
    description: 'Friendly doubles, all levels. Bring a racket if you have one.',
    category: 'sports',
    interests: ['badminton'],
    startsAt: start,
    venueName: 'Cary Tennis Park',
    location: { cell: CARY, areaLabel: 'Cary, NC' },
    maxParticipants: 4,
    ...overrides,
  };
}
