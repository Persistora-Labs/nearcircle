import { CONTENT_CELL_PRECISION, cellCenter, encodeGeohash, snapToCell } from '@nearcircle/shared';
import { keys } from '../src/store/keys';
import { describe, expect, it } from 'vitest';
import { CARY, CHARLOTTE, DAY, DURHAM, HOUR, LONDON, activityBody, setup } from './helpers';

describe('activities', () => {
  it('creates, discovers nearby, and respects radius', async () => {
    const t = setup();
    const org = await t.user('organizer');
    const near = await t.user('neighbor', { cell: DURHAM });
    const far = await t.user('faraway', { cell: CHARLOTTE });
    const created = await t.call('POST', '/v1/activities', { token: org.token, body: activityBody(t.nowIso()) });
    expect(created.status).toBe(201);
    expect(created.body.activity.participantCount).toBe(1);
    expect(created.body.activity.joined).toBe(true);
    expect(JSON.stringify(created.body)).not.toContain(CARY);

    const fromDurham = await t.call('GET', '/v1/activities/nearby?radius=25', { token: near.token });
    expect(fromDurham.body.items.map((a: any) => a.id)).toContain(created.body.activity.id);
    expect(fromDurham.body.items[0].distance).toMatch(/^Within/);
    const tooTight = await t.call('GET', '/v1/activities/nearby?radius=5', { token: near.token });
    expect(tooTight.body.items).toHaveLength(0);
    const fromCharlotte = await t.call('GET', '/v1/activities/nearby?radius=25', { token: far.token });
    expect(fromCharlotte.body.items).toHaveLength(0);
    const global = await t.call('GET', '/v1/activities/nearby?radius=global', { token: far.token });
    expect(global.body.items).toHaveLength(1);
    // Logged-out city pages work from a public place, never from arbitrary coordinates.
    const city = await t.call('GET', '/v1/activities/nearby?place=us-nc-cary&radius=10');
    expect(city.body.items).toHaveLength(1);
    expect(city.body.items[0].distance).toBeNull();
    // Interest landing pages filter by topic.
    const topic = created.body.activity.interests[0];
    const byTopic = await t.call('GET', `/v1/activities/nearby?place=us-nc-cary&radius=10&interest=${topic}`);
    expect(byTopic.body.items).toHaveLength(1);
    const otherTopic = await t.call('GET', '/v1/activities/nearby?place=us-nc-cary&radius=10&interest=' + (topic === 'yoga' ? 'books' : 'yoga'));
    expect(otherTopic.body.items).toHaveLength(0);
    expect((await t.call('GET', '/v1/activities/nearby?place=us-nc-cary&interest=nope')).status).toBe(400);
  });

  it('defaults to the organizer’s ~5 km area (never their own cell) when no location is given', async () => {
    const t = setup();
    const org = await t.user('homebody');
    const neighbor = await t.user('nextdoor');
    const { location: _omit, ...body } = activityBody(t.nowIso());
    const created = await t.call('POST', '/v1/activities', { token: org.token, body });
    expect(created.status).toBe(201);
    expect(created.body.activity.areaLabel).toBe('Cary, NC');
    const stored = (await t.table.get(keys.activity(created.body.activity.id))) as Record<string, unknown>;
    expect(stored.cell).toBe(snapToCell(cellCenter(CARY.slice(0, 5)), CONTENT_CELL_PRECISION).cell);
    expect(stored.approxLocation).toBe(true);
    // Same distance floor as people and posts, so the organizer's home can't be narrowed down.
    const seen = await t.call('GET', `/v1/activities/${created.body.activity.id}`, { token: neighbor.token });
    expect(seen.body.activity.distance).toBe('Within 5 mi');
  });

  it('joins, leaves, enforces capacity and start time', async () => {
    const t = setup();
    const org = await t.user('org');
    const people = await Promise.all(['pat1', 'pat2', 'pat3', 'pat4'].map((n) => t.user(n)));
    const { body } = await t.call('POST', '/v1/activities', { token: org.token, body: activityBody(t.nowIso(), { maxParticipants: 3 }) });
    const id = body.activity.id;
    expect((await t.call('POST', `/v1/activities/${id}/join`, { token: people[0]!.token })).status).toBe(200);
    expect((await t.call('POST', `/v1/activities/${id}/join`, { token: people[0]!.token })).status).toBe(200); // idempotent
    expect((await t.call('POST', `/v1/activities/${id}/join`, { token: people[1]!.token })).status).toBe(200);
    const full = await t.call('POST', `/v1/activities/${id}/join`, { token: people[2]!.token });
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe('activity_full');
    await t.call('DELETE', `/v1/activities/${id}/join`, { token: people[1]!.token });
    expect((await t.call('POST', `/v1/activities/${id}/join`, { token: people[2]!.token })).status).toBe(200);
    const view = await t.call('GET', `/v1/activities/${id}`, { token: org.token });
    expect(view.body.activity.participantCount).toBe(3);
    // The participant list is for the people going, not for every viewer.
    const going = await t.call('GET', `/v1/activities/${id}/participants`, { token: people[0]!.token });
    expect(going.status).toBe(200);
    expect(going.body.items).toHaveLength(3);
    expect((await t.call('GET', `/v1/activities/${id}/participants`, { token: people[3]!.token })).status).toBe(403);
    expect((await t.call('DELETE', `/v1/activities/${id}/join`, { token: org.token })).status).toBe(400);
    const mine = await t.call('GET', '/v1/me/activities', { token: people[0]!.token });
    expect(mine.body.items.map((a: any) => a.id)).toEqual([id]);
    t.advance(3 * DAY);
    expect((await t.call('POST', `/v1/activities/${id}/join`, { token: people[3]!.token })).status).toBe(409);
  });

  it('cancels and drops out of discovery', async () => {
    const t = setup();
    const org = await t.user('org');
    const other = await t.user('other');
    const { body } = await t.call('POST', '/v1/activities', { token: org.token, body: activityBody(t.nowIso()) });
    expect((await t.call('POST', `/v1/activities/${body.activity.id}/cancel`, { token: other.token })).status).toBe(403);
    expect((await t.call('POST', `/v1/activities/${body.activity.id}/cancel`, { token: org.token })).status).toBe(200);
    const nearby = await t.call('GET', '/v1/activities/nearby?radius=10', { token: other.token });
    expect(nearby.body.items).toHaveLength(0);
  });

  it('is idempotent with an Idempotency-Key', async () => {
    const t = setup();
    const org = await t.user('org');
    const headers = { 'Idempotency-Key': 'create-act-0001' };
    const a = await t.call('POST', '/v1/activities', { token: org.token, body: activityBody(t.nowIso()), headers });
    const b = await t.call('POST', '/v1/activities', { token: org.token, body: activityBody(t.nowIso()), headers });
    expect(a.body.activity.id).toBe(b.body.activity.id);
    const mine = await t.call('GET', '/v1/me/activities', { token: org.token });
    expect(mine.body.items).toHaveLength(1);
  });

  it('paginates across geo partitions without gaps or duplicates', async () => {
    const t = setup();
    const viewer = await t.user('viewer');
    // Spread activities across the Triangle so several partitions are involved.
    const spots = [
      [35.79, -78.78],
      [35.99, -78.9],
      [35.77, -78.64],
      [35.73, -78.85],
      [35.91, -79.05],
      [35.65, -78.83],
    ] as const;
    const ids: string[] = [];
    // New accounts may create 5 activities a day, so use five organizers.
    for (let o = 0; o < 5; o++) {
      const org = await t.user(`org${o}`);
      for (let j = 0; j < 5; j++) {
        const i = o * 5 + j;
        const [lat, lng] = spots[i % spots.length]!;
        const res = await t.call('POST', '/v1/activities', {
          token: org.token,
          body: activityBody(t.nowIso(), {
            title: `Activity number ${i}`,
            startsAt: new Date(Date.parse(t.nowIso()) + ((i * 7) % 25 + 1) * HOUR).toISOString(),
            location: { cell: encodeGeohash(lat, lng, CONTENT_CELL_PRECISION), areaLabel: 'Triangle' },
          }),
        });
        expect(res.status).toBe(201);
        ids.push(res.body.activity.id);
      }
    }
    const seen: string[] = [];
    const starts: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: any = await t.call('GET', `/v1/activities/nearby?radius=25&limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { token: viewer.token });
      expect(res.status).toBe(200);
      for (const a of res.body.items) {
        seen.push(a.id);
        starts.push(a.startsAt);
      }
      cursor = res.body.cursor;
      pages++;
    } while (cursor && pages < 20);
    expect(new Set(seen).size).toBe(seen.length);
    expect(new Set(seen)).toEqual(new Set(ids));
    expect([...starts].sort()).toEqual(starts);
  });
});

describe('posts, comments and reactions', () => {
  it('publishes to nearby, global, tag and following feeds', async () => {
    const t = setup();
    const a = await t.user('poster');
    const b = await t.user('reader', { cell: DURHAM });
    const london = await t.user('londoner', { cell: LONDON });
    const post = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'Anyone up for #badminton tonight near Cary?' } });
    expect(post.status).toBe(201);
    expect(post.body.post.hashtags).toEqual(['badminton']);
    expect(post.body.post.interests).toEqual(['badminton']);

    const nearby = await t.call('GET', '/v1/feed?type=nearby&radius=25', { token: b.token });
    expect(nearby.body.items).toHaveLength(1);
    expect(nearby.body.items[0].distance).toMatch(/^Within (5|10|25) mi$/);
    expect((await t.call('GET', '/v1/feed?type=nearby&radius=25', { token: london.token })).body.items).toHaveLength(0);
    expect((await t.call('GET', '/v1/feed?type=global', { token: london.token })).body.items).toHaveLength(1);
    expect((await t.call('GET', '/v1/tags/badminton', { token: london.token })).body.items).toHaveLength(1);
    expect((await t.call('GET', '/v1/feed?type=interest&interest=badminton', { token: london.token })).body.items).toHaveLength(1);

    expect((await t.call('GET', '/v1/feed?type=following', { token: b.token })).body.items).toHaveLength(0);
    await t.call('POST', `/v1/users/${a.id}/follow`, { token: b.token });
    expect((await t.call('GET', '/v1/feed?type=following', { token: b.token })).body.items).toHaveLength(1);
  });

  it('places posts at a ~5 km area, never the author’s precise cell', async () => {
    const t = setup();
    const a = await t.user('poster');
    const post = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'hello neighbors' } });
    const stored = await t.table.get({ pk: `POST#${post.body.post.id}`, sk: 'META' });
    expect(String(stored!.cell)).toHaveLength(5);
    const reader = await t.user('reader');
    const feed = await t.call('GET', '/v1/feed?type=nearby&radius=1', { token: reader.token });
    // Same area: label is floored to stay coarse.
    expect(feed.body.items[0]?.distance ?? 'Within 5 mi').toBe('Within 5 mi');
  });

  it('counts reactions and comments, supports saving, and lets authors delete', async () => {
    const t = setup();
    const a = await t.user('author');
    const b = await t.user('fan');
    const c = await t.user('fan2');
    const { body } = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'Sunrise hike at Umstead this weekend?' } });
    const id = body.post.id;
    await t.call('PUT', `/v1/posts/${id}/reaction`, { token: b.token, body: { type: 'like' } });
    await t.call('PUT', `/v1/posts/${id}/reaction`, { token: c.token, body: { type: 'like' } });
    await t.call('PUT', `/v1/posts/${id}/reaction`, { token: c.token, body: { type: 'love' } });
    let view = await t.call('GET', `/v1/posts/${id}`, { token: b.token });
    expect(view.body.post.reactionCounts).toEqual({ like: 1, love: 1 });
    expect(view.body.post.myReaction).toBe('like');
    await t.call('DELETE', `/v1/posts/${id}/reaction`, { token: b.token });
    view = await t.call('GET', `/v1/posts/${id}`, { token: b.token });
    expect(view.body.post.reactionCounts).toEqual({ love: 1 });

    const comment = await t.call('POST', `/v1/posts/${id}/comments`, { token: b.token, body: { body: 'Count me in!' } });
    expect(comment.status).toBe(201);
    await t.call('POST', `/v1/posts/${id}/comments`, { token: c.token, body: { body: 'Me too', parentId: comment.body.comment.id } });
    const comments = await t.call('GET', `/v1/posts/${id}/comments`);
    expect(comments.body.items.map((x: any) => x.body)).toEqual(['Count me in!', 'Me too']);
    view = await t.call('GET', `/v1/posts/${id}`, { token: b.token });
    expect(view.body.post.commentCount).toBe(2);

    await t.call('PUT', `/v1/posts/${id}/save`, { token: b.token });
    expect((await t.call('GET', '/v1/me/saved', { token: b.token })).body.items).toHaveLength(1);

    expect((await t.call('DELETE', `/v1/posts/${id}`, { token: b.token })).status).toBe(403);
    expect((await t.call('DELETE', `/v1/posts/${id}`, { token: a.token })).status).toBe(200);
    expect((await t.call('GET', `/v1/posts/${id}`, { token: b.token })).status).toBe(404);
    expect((await t.call('GET', '/v1/feed?type=nearby', { token: b.token })).body.items).toHaveLength(0);
  });

  it('ranks trending posts deterministically by engagement and age', async () => {
    const t = setup();
    const a = await t.user('author');
    const fans = await Promise.all(['fan1', 'fan2', 'fan3'].map((n) => t.user(n)));
    const old = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'older but popular post' } });
    t.advance(2 * HOUR);
    await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'newer quiet post' } });
    for (const f of fans) await t.call('PUT', `/v1/posts/${old.body.post.id}/reaction`, { token: f.token, body: { type: 'cheer' } });
    const trending = await t.call('GET', '/v1/feed?type=trending', { token: fans[0]!.token });
    expect(trending.body.items[0].id).toBe(old.body.post.id);
  });

  it('blocks duplicate spam and rate limits bursts', async () => {
    const t = setup();
    const a = await t.user('spammer');
    const text = { body: 'Buy cheap followers now at my site!!' };
    expect((await t.call('POST', '/v1/posts', { token: a.token, body: text })).status).toBe(201);
    const dup = await t.call('POST', '/v1/posts', { token: a.token, body: text });
    expect(dup.status).toBe(409);
    // New accounts get half the hourly allowance (10 → 5).
    let last = 201;
    for (let i = 0; i < 6; i++) last = (await t.call('POST', '/v1/posts', { token: a.token, body: { body: `post ${i} text` } })).status;
    expect(last).toBe(429);
  });

  it('rejects forged cursors', async () => {
    const t = setup();
    const a = await t.user('anna');
    const res = await t.call('GET', '/v1/feed?type=nearby&cursor=eyJzIjoiZmVlZC1uZWFyYnkiLCJ2IjoiWlpaWiJ9.forged', { token: a.token });
    expect(res.status).toBe(400);
  });
});

describe('circles', () => {
  it('supports public and private circles with moderated membership', async () => {
    const t = setup();
    const owner = await t.user('owner');
    const member = await t.user('member');
    const outsider = await t.user('outsider');
    const pub = await t.call('POST', '/v1/circles', {
      token: owner.token,
      body: { name: 'Raleigh Badminton Players', description: 'Weekly games', visibility: 'public', interests: ['badminton'], rules: ['Be kind'], location: { cell: CARY, areaLabel: 'Raleigh area' } },
    });
    expect(pub.status).toBe(201);
    expect(pub.body.circle.slug).toBe('raleigh-badminton-players');
    const dupName = await t.call('POST', '/v1/circles', {
      token: owner.token,
      body: { name: 'Raleigh Badminton Players', description: 'Second', visibility: 'public', interests: ['badminton'] },
    });
    expect(dupName.body.circle.slug).toBe('raleigh-badminton-players-2');

    const nearby = await t.call('GET', '/v1/circles/nearby?radius=25', { token: member.token });
    expect(nearby.body.items.map((c: any) => c.id)).toContain(pub.body.circle.id);
    expect((await t.call('POST', `/v1/circles/${pub.body.circle.id}/join`, { token: member.token })).body.membership).toBe('member');
    const post = await t.call('POST', '/v1/posts', { token: member.token, body: { body: 'Court booked for Saturday', circleId: pub.body.circle.id } });
    expect(post.status).toBe(201);
    expect((await t.call('GET', `/v1/circles/${pub.body.circle.id}/posts`)).body.items).toHaveLength(1);

    t.advance(25 * HOUR); // new-account circle allowance is 2 per day
    const priv = await t.call('POST', '/v1/circles', {
      token: owner.token,
      body: { name: 'Founders Dinner Club', description: 'Private', visibility: 'private', interests: ['startups'] },
    });
    const cid = priv.body.circle.id;
    await t.call('POST', '/v1/posts', { token: owner.token, body: { body: 'Members-only plans', circleId: cid } });
    expect((await t.call('GET', `/v1/circles/${cid}/posts`, { token: outsider.token })).status).toBe(403);
    expect((await t.call('POST', `/v1/circles/${cid}/join`, { token: outsider.token })).body.membership).toBe('pending');
    expect((await t.call('GET', `/v1/circles/${cid}/posts`, { token: outsider.token })).status).toBe(403);
    expect((await t.call('POST', `/v1/circles/${cid}/members/${outsider.id}/approve`, { token: member.token })).status).toBe(403);
    expect((await t.call('POST', `/v1/circles/${cid}/members/${outsider.id}/approve`, { token: owner.token })).status).toBe(200);
    expect((await t.call('GET', `/v1/circles/${cid}/posts`, { token: outsider.token })).body.items).toHaveLength(1);
    // Private circle posts never reach public feeds.
    expect((await t.call('GET', '/v1/feed?type=global', { token: member.token })).body.items).toHaveLength(0);
    const mine = await t.call('GET', '/v1/me/circles', { token: outsider.token });
    expect(mine.body.items.map((c: any) => c.id)).toEqual([cid]);
  });

  it('places a circle in the creator’s area when asked', async () => {
    const t = setup();
    const owner = await t.user('circler');
    const durham = await t.user('durhamite', { cell: DURHAM });
    const res = await t.call('POST', '/v1/circles', {
      token: owner.token,
      body: { name: 'Cary Trail Crew', description: 'Weekend hikes', visibility: 'public', interests: ['hiking'], location: 'area' },
    });
    expect(res.status).toBe(201);
    expect(res.body.circle.areaLabel).toBe('Cary, NC');
    const nearby = await t.call('GET', '/v1/circles/nearby?radius=25', { token: durham.token });
    expect(nearby.body.items.map((c: any) => c.id)).toContain(res.body.circle.id);
    expect(nearby.body.items[0].distance).toMatch(/^Within/);
  });

  it('finds circles and activities through search', async () => {
    const t = setup();
    const a = await t.user('finder');
    await t.call('POST', '/v1/circles', { token: a.token, body: { name: 'Triangle Software Engineers', description: 'x', visibility: 'public', interests: ['tech'] } });
    await t.call('POST', '/v1/activities', { token: a.token, body: activityBody(t.nowIso(), { title: 'Pickup cricket at Morrisville' }) });
    expect((await t.call('GET', '/v1/search?type=circles&q=softw', { token: a.token })).body.items).toHaveLength(1);
    expect((await t.call('GET', '/v1/search?type=activities&q=cricket', { token: a.token })).body.items).toHaveLength(1);
    expect((await t.call('GET', '/v1/search?type=activities&q=cricket')).status).toBe(401);
  });
});
