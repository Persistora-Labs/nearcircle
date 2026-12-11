import { keys } from '../src/store/keys';
import { describe, expect, it } from 'vitest';
import { issueDevToken } from '../src/lib/auth';
import { CARY, DAY, activityBody, setup } from './helpers';

describe('sign-in and onboarding', () => {
  it('creates an account on first session and requires onboarding before posting', async () => {
    const t = setup();
    const token = await issueDevToken(t.config, 'new@example.test');
    const first = await t.call('POST', '/v1/session', { token });
    expect(first.status).toBe(201);
    expect(first.body.me.onboarded).toBe(false);
    const again = await t.call('POST', '/v1/session', { token });
    expect(again.status).toBe(200);
    expect(again.body.me.id).toBe(first.body.me.id);
    const blocked = await t.call('POST', '/v1/posts', { token, body: { body: 'hello there' } });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('onboarding_required');
  });

  it('rejects unauthenticated and forged tokens', async () => {
    const t = setup();
    expect((await t.call('GET', '/v1/me')).status).toBe(401);
    // A well-formed HS256 token with a made-up signature.
    const part = (s: string) => Buffer.from(s).toString('base64url');
    const forgedToken = [part('{"alg":"HS256"}'), part('{"sub":"x"}'), part('signature-forged')].join('.');
    const forged = await t.call('GET', '/v1/me', { token: forgedToken });
    expect(forged.status).toBe(401);
  });

  it('enforces the 18+ rule without storing the birth date, and does not allow retries', async () => {
    const t = setup();
    const token = await issueDevToken(t.config, 'teen@example.test');
    await t.call('POST', '/v1/session', { token });
    const body = {
      username: 'teen_user',
      displayName: 'Teen',
      birthDate: '2012-01-01',
      interests: ['tech'],
      location: { cell: CARY, areaLabel: 'Cary, NC' },
      acceptTerms: true,
    };
    const res = await t.call('POST', '/v1/me/onboarding', { token, body });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('age_restricted');
    const retry = await t.call('POST', '/v1/me/onboarding', { token, body: { ...body, birthDate: '1990-01-01' } });
    expect(retry.status).toBe(403);
    const dump = JSON.stringify([...(t.table as any).items.values()]);
    expect(dump).not.toContain('2012-01-01');
  });

  it('keeps usernames unique and reserved names unavailable', async () => {
    const t = setup();
    await t.user('maya');
    const token = await issueDevToken(t.config, 'other@example.test');
    await t.call('POST', '/v1/session', { token });
    const base = { displayName: 'X', birthDate: '1990-01-01', interests: ['tech'], location: { cell: CARY, areaLabel: 'Cary' }, acceptTerms: true };
    const taken = await t.call('POST', '/v1/me/onboarding', { token, body: { ...base, username: 'Maya' } });
    expect(taken.status).toBe(409);
    const reserved = await t.call('POST', '/v1/me/onboarding', { token, body: { ...base, username: 'admin' } });
    expect(reserved.status).toBe(400);
    expect((await t.call('GET', '/v1/usernames/maya/available')).body.available).toBe(false);
    expect((await t.call('GET', '/v1/usernames/fresh_name/available')).body.available).toBe(true);
  });

  it('updates settings and profile repeatedly without breaking search indexes', async () => {
    const t = setup();
    const a = await t.user('repeat', { discoverable: false });
    const b = await t.user('finder');
    for (const discoverable of [true, false, true]) {
      const res = await t.call('PUT', '/v1/me/settings', { token: a.token, body: { discoverable, profileVisibility: 'members', distanceUnit: 'mi', showArea: true, allowFollows: true } });
      expect(res.status).toBe(200);
      expect(res.body.me.settings.discoverable).toBe(discoverable);
    }
    expect((await t.call('PATCH', '/v1/me', { token: a.token, body: { bio: 'Same name, new bio' } })).status).toBe(200);
    expect((await t.call('PATCH', '/v1/me', { token: a.token, body: { displayName: 'Repeat Renamed' } })).status).toBe(200);
    const found = await t.call('GET', '/v1/search?type=people&q=renamed', { token: b.token });
    expect(found.body.items.map((u: any) => u.username)).toEqual(['repeat']);
    const stale = await t.call('GET', '/v1/search?type=people&q=Repeat', { token: b.token });
    expect(stale.body.items).toHaveLength(1);
  });

  it('attributes sign-ups to a referring account, ignoring unknown refs', async () => {
    const t = setup();
    const host = await t.user('hostess');
    const token = await issueDevToken(t.config, 'invited@example.test');
    const created = await t.call('POST', '/v1/session', { token, body: { ref: 'hostess' } });
    expect(created.status).toBe(201);
    const priv = (await t.table.get(keys.userPrivate(created.body.me.id))) as Record<string, unknown>;
    expect(priv.referredBy).toBe(host.id);
    const stray = await issueDevToken(t.config, 'stray@example.test');
    const other = await t.call('POST', '/v1/session', { token: stray, body: { ref: 'nobody-here' } });
    expect(other.status).toBe(201);
    expect(((await t.table.get(keys.userPrivate(other.body.me.id))) as Record<string, unknown>).referredBy).toBeUndefined();
    // The referral is never exposed to other members.
    expect(JSON.stringify(created.body)).not.toContain(host.id);
  });

  it('rejects precise coordinates: only precision-6 cells are accepted', async () => {
    const t = setup();
    const token = await issueDevToken(t.config, 'precise@example.test');
    await t.call('POST', '/v1/session', { token });
    const res = await t.call('POST', '/v1/me/onboarding', {
      token,
      body: { username: 'precise', displayName: 'P', birthDate: '1990-01-01', interests: ['tech'], location: { cell: 'dnrgrq2k5x', areaLabel: 'x' }, acceptTerms: true },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.fields['location.cell']).toBeDefined();
  });
});

describe('profiles and privacy', () => {
  it('never returns cells, coordinates or private fields', async () => {
    const t = setup();
    const a = await t.user('alex', { visibility: 'public' });
    const b = await t.user('bea');
    const me = await t.call('GET', '/v1/me', { token: a.token });
    const profile = await t.call('GET', '/v1/users/alex', { token: b.token });
    const anon = await t.call('GET', '/v1/users/alex');
    for (const res of [me, profile, anon]) {
      const s = JSON.stringify(res.body);
      expect(s).not.toContain(CARY);
      expect(s).not.toMatch(/"cell"|"lat"|"lng"|email|birth/);
    }
    expect(anon.body.profile.visibility).toBe('full');
  });

  it('limits members-only and private profiles', async () => {
    const t = setup();
    await t.user('quiet', { visibility: 'private' });
    await t.user('member', { visibility: 'members' });
    const viewer = await t.user('viewer');
    const anon = await t.call('GET', '/v1/users/member');
    expect(anon.body.profile.visibility).toBe('limited');
    expect(anon.body.profile.bio).toBe('');
    const signedIn = await t.call('GET', '/v1/users/member', { token: viewer.token });
    expect(signedIn.body.profile.visibility).toBe('full');
    const priv = await t.call('GET', '/v1/users/quiet', { token: viewer.token });
    expect(priv.body.profile.visibility).toBe('limited');
    const search = await t.call('GET', '/v1/search?type=people&q=quiet', { token: viewer.token });
    expect(search.body.items).toHaveLength(0);
  });

  it('follows, unfollows and keeps counters right', async () => {
    const t = setup();
    const a = await t.user('ann');
    const b = await t.user('ben');
    expect((await t.call('POST', `/v1/users/${b.id}/follow`, { token: a.token })).status).toBe(200);
    expect((await t.call('POST', `/v1/users/${b.id}/follow`, { token: a.token })).status).toBe(200); // idempotent
    let ben = await t.call('GET', '/v1/users/ben', { token: a.token });
    expect(ben.body.profile.followerCount).toBe(1);
    expect(ben.body.profile.isFollowing).toBe(true);
    await t.call('DELETE', `/v1/users/${b.id}/follow`, { token: a.token });
    ben = await t.call('GET', '/v1/users/ben', { token: a.token });
    expect(ben.body.profile.followerCount).toBe(0);
    const notes = await t.call('GET', '/v1/notifications', { token: b.token });
    expect(notes.body.items[0].kind).toBe('follow');
  });
});

describe('people discovery safeguards', () => {
  it('requires opt-in from both sides and shows only coarse distances', async () => {
    const t = setup();
    const lurker = await t.user('lurker', { discoverable: false });
    const a = await t.user('ava', { interests: ['badminton'] });
    await t.user('raj', { interests: ['badminton', 'cricket'] });
    await t.user('hidden', { interests: ['badminton'], discoverable: false });
    await t.user('nomatch', { interests: ['yoga'] });

    const denied = await t.call('GET', '/v1/discover/people', { token: lurker.token });
    expect(denied.status).toBe(403);

    const res = await t.call('GET', '/v1/discover/people?radius=10', { token: a.token });
    expect(res.status).toBe(200);
    const names = res.body.items.map((p: any) => p.username);
    expect(names).toContain('raj');
    expect(names).not.toContain('hidden');
    expect(names).not.toContain('nomatch');
    expect(names).not.toContain('ava');
    // Same cell, still never "Within 1 mi".
    expect(res.body.items[0].distance).toBe('Within 5 mi');
  });
});

describe('data rights', () => {
  it('exports account data', async () => {
    const t = setup();
    const a = await t.user('exporter');
    await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'my first post here' } });
    const res = await t.call('GET', '/v1/me/export', { token: a.token });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.body.posts).toHaveLength(1);
    expect(res.body.profile.username).toBe('exporter');
  });

  it('deletes an account: content removed, identity revoked, username held for 30 days', async () => {
    const t = setup();
    const a = await t.user('leaver');
    const b = await t.user('stayer');
    const post = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'soon to be gone #bye' } });
    await t.call('POST', `/v1/users/${b.id}/follow`, { token: a.token });
    const act = await t.call('POST', '/v1/activities', {
      token: b.token,
      body: activityBody(t.nowIso()),
    });
    await t.call('POST', `/v1/activities/${act.body.activity.id}/join`, { token: a.token });

    const wrong = await t.call('DELETE', '/v1/me', { token: a.token, body: { confirm: 'nope' } });
    expect(wrong.status).toBe(400);
    const del = await t.call('DELETE', '/v1/me', { token: a.token, body: { confirm: 'leaver' } });
    expect(del.status).toBe(200);
    expect(t.deleted).toHaveLength(1);

    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: b.token })).status).toBe(404);
    expect((await t.call('GET', '/v1/users/leaver', { token: b.token })).status).toBe(404);
    const activity = await t.call('GET', `/v1/activities/${act.body.activity.id}`, { token: b.token });
    expect(activity.body.activity.participantCount).toBe(1);
    const stayer = await t.call('GET', '/v1/users/stayer', { token: b.token });
    expect(stayer.body.profile.followerCount).toBe(0);

    // Old token no longer maps to an account; a fresh session starts over.
    expect((await t.call('GET', '/v1/me', { token: a.token })).status).toBe(401);
    expect((await t.call('GET', '/v1/usernames/leaver/available')).body.available).toBe(false);
    t.advance(31 * DAY);
    expect((await t.call('GET', '/v1/usernames/leaver/available')).body.available).toBe(true);
  });
});
