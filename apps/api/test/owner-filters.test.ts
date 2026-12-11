import { describe, expect, it } from 'vitest';
import { CARY, activityBody, setup } from './helpers';

/**
 * Backlog #33: every content list applies the same owner rules as the feeds. Three authors post
 * the same kinds of content; the viewer then blocks one and an admin suspends another. Every
 * route must show the remaining author's content only.
 */
async function world() {
  const t = setup();
  const viewer = await t.user('viewer');
  const admin = await t.user('reviewer');
  await t.makeAdmin(admin.id);
  const authors = { shown: await t.user('shown'), hidden: await t.user('hidden'), blocked: await t.user('blocked') };

  const hub = await t.call('POST', '/v1/circles', {
    token: authors.shown.token,
    body: { name: 'Cary Neighbours', description: 'Everyone nearby', visibility: 'public', interests: ['tech'], location: { cell: CARY, areaLabel: 'Cary, NC' } },
  });
  expect(hub.status).toBe(201);
  const hubId = hub.body.circle.id as string;
  for (const p of [authors.hidden, authors.blocked, viewer]) {
    expect((await t.call('POST', `/v1/circles/${hubId}/join`, { token: p.token })).status).toBe(200);
  }

  for (const [name, p] of Object.entries(authors)) {
    const post = await t.call('POST', '/v1/posts', { token: p.token, body: { body: `Hello from ${name} #ownerfilter` } });
    expect(post.status).toBe(201);
    expect((await t.call('PUT', `/v1/posts/${post.body.post.id}/save`, { token: viewer.token })).status).toBe(200);
    expect((await t.call('POST', '/v1/posts', { token: p.token, body: { body: `Circle news from ${name}`, circleId: hubId } })).status).toBe(201);
    const act = await t.call('POST', '/v1/activities', {
      token: p.token,
      body: activityBody(t.nowIso(), { title: `Zumba with ${name}`, circleId: hubId }),
    });
    expect(act.status).toBe(201);
    const circle = await t.call('POST', '/v1/circles', {
      token: p.token,
      body: { name: `Zumba club ${name}`, description: 'Dance', visibility: 'public', interests: ['tech'], location: { cell: CARY, areaLabel: 'Cary, NC' } },
    });
    expect(circle.status).toBe(201);
  }

  expect((await t.call('POST', `/v1/users/${authors.blocked.id}/block`, { token: viewer.token })).status).toBe(200);
  const suspend = await t.call('POST', `/v1/admin/users/${authors.hidden.id}/status`, { token: admin.token, body: { status: 'suspended' } });
  expect(suspend.status).toBe(200);

  const get = async (path: string) => {
    const res = await t.call('GET', path, { token: viewer.token });
    expect(res.status).toBe(200);
    return res.body.items as any[];
  };
  return { t, viewer, admin, authors, hubId, get };
}

const owners = (items: any[], field: 'author' | 'organizer') => items.map((i) => i[field].username).sort();

describe('owner filters on every read path (#33)', () => {
  it('hashtag pages', async () => {
    const { get } = await world();
    expect(owners(await get('/v1/tags/ownerfilter'), 'author')).toEqual(['shown']);
  });

  it('circle posts and circle activities', async () => {
    const { get, hubId } = await world();
    expect(owners(await get(`/v1/circles/${hubId}/posts`), 'author')).toEqual(['shown']);
    expect(owners(await get(`/v1/circles/${hubId}/activities`), 'organizer')).toEqual(['shown']);
  });

  it('saved posts', async () => {
    const { get } = await world();
    expect(owners(await get('/v1/me/saved'), 'author')).toEqual(['shown']);
  });

  it('search for activities and circles', async () => {
    const { get } = await world();
    expect(owners(await get('/v1/search?type=activities&q=zumba'), 'organizer')).toEqual(['shown']);
    expect((await get('/v1/search?type=circles&q=zumba')).map((c) => c.name)).toEqual(['Zumba club shown']);
  });

  it('nearby circles', async () => {
    const { get } = await world();
    const names = (await get('/v1/circles/nearby?radius=25')).map((c) => c.name).sort();
    expect(names).toEqual(['Cary Neighbours', 'Zumba club shown']);
  });

  it('feeds and nearby activities keep the same rules', async () => {
    const { get } = await world();
    expect(owners(await get('/v1/feed?type=nearby&radius=25'), 'author')).toEqual(['shown', 'shown']);
    expect(owners(await get('/v1/activities/nearby?radius=25'), 'organizer')).toEqual(['shown']);
  });

  it('reinstating an account shows its content again', async () => {
    const { t, admin, authors, get } = await world();
    await t.call('POST', `/v1/admin/users/${authors.hidden.id}/status`, { token: admin.token, body: { status: 'active' } });
    expect(owners(await get('/v1/tags/ownerfilter'), 'author')).toEqual(['hidden', 'shown']);
  });
});
