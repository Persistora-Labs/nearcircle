import { describe, expect, it } from 'vitest';
import { newId } from '../src/lib/ids';
import { keys } from '../src/store/keys';
import { CARY, activityBody, setup } from './helpers';

// Regression tests for issues found while writing docs/api/api-spec.md and docs/architecture/data-model.md.

describe('ids', () => {
  it('keeps ids for one timestamp in order while many other timestamps are issued in between', () => {
    // Tests run on a fixed clock while every request also takes a real-clock request id. The fixed
    // timestamp must stay monotonic however many real-clock ids come in between its uses.
    const fixed = Date.parse('2031-01-01T00:00:00Z');
    const ids = [newId(fixed)];
    for (let i = 1; i <= 2000; i++) {
      newId(fixed + 1000 + i);
      if (i % 10 === 0) ids.push(newId(fixed));
    }
    expect([...ids].sort()).toEqual(ids);
  });
});

describe('posts and comments', () => {
  it('replays a retried post with the same Idempotency-Key instead of flagging it as a duplicate', async () => {
    const t = setup();
    const a = await t.user('retry_author');
    const body = { body: 'Looking for a doubles partner this Saturday morning' };
    const headers = { 'Idempotency-Key': 'retry-key-0001' };
    const first = await t.call('POST', '/v1/posts', { token: a.token, body, headers });
    expect(first.status).toBe(201);
    const retry = await t.call('POST', '/v1/posts', { token: a.token, body, headers });
    expect(retry.status).toBe(201);
    expect(retry.body.post.id).toBe(first.body.post.id);
    // A new request with the same text is still caught by the duplicate brake.
    const again = await t.call('POST', '/v1/posts', { token: a.token, body, headers: { 'Idempotency-Key': 'retry-key-0002' } });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('duplicate_post');
  });

  it('decrements the comment count once when a comment is deleted', async () => {
    const t = setup();
    const a = await t.user('poster');
    const b = await t.user('commenter');
    const post = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'Farmers market on Saturday?' } });
    const id = post.body.post.id;
    const comment = await t.call('POST', `/v1/posts/${id}/comments`, { token: b.token, body: { body: 'Yes, 9am!' } });
    expect((await t.call('GET', `/v1/posts/${id}`, { token: a.token })).body.post.commentCount).toBe(1);
    expect((await t.call('DELETE', `/v1/posts/${id}/comments/${comment.body.comment.id}`, { token: b.token })).status).toBe(200);
    expect((await t.call('DELETE', `/v1/posts/${id}/comments/${comment.body.comment.id}`, { token: b.token })).status).toBe(404);
    expect((await t.call('GET', `/v1/posts/${id}`, { token: a.token })).body.post.commentCount).toBe(0);
  });

  it("erases the text of a post its author deletes, including from the data export", async () => {
    const t = setup();
    const a = await t.user('regretful');
    const post = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'I should not have said this #oops' } });
    expect((await t.call('DELETE', `/v1/posts/${post.body.post.id}`, { token: a.token })).status).toBe(200);
    const stored = await t.table.get(keys.post(post.body.post.id));
    expect(stored?.body).toBe('');
    expect(stored?.hashtags).toEqual([]);
    const exported = await t.call('GET', '/v1/me/export', { token: a.token });
    expect(JSON.stringify(exported.body)).not.toContain('should not have said');
  });

  it('reads the previous calendar month for the interest feed on the first of the month', async () => {
    const t = setup(new Date('2026-02-25T12:00:00Z'));
    const a = await t.user('hiker', { interests: ['hiking'] });
    await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'Who wants to #hiking at Umstead?' } });
    t.advance(4 * 24 * 3600_000); // 2026-03-01: now - 31 days would land in January
    const feed = await t.call('GET', '/v1/feed?type=interest&interest=hiking', { token: a.token });
    expect(feed.status).toBe(200);
    expect(feed.body.items).toHaveLength(1);
  });
});

describe('activities', () => {
  it('cancels only scheduled activities and keeps hidden ones out of participants\' lists', async () => {
    const t = setup();
    const org = await t.user('host');
    const act = await t.call('POST', '/v1/activities', { token: org.token, body: activityBody(t.nowIso()) });
    const id = act.body.activity.id;
    expect((await t.call('POST', `/v1/activities/${id}/cancel`, { token: org.token })).status).toBe(200);
    const again = await t.call('POST', `/v1/activities/${id}/cancel`, { token: org.token });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('not_cancellable');

    const hidden = await t.call('POST', '/v1/activities', { token: org.token, body: activityBody(t.nowIso(), { title: 'Evening pickleball' }) });
    const guest = await t.user('guest_player');
    await t.call('POST', `/v1/activities/${hidden.body.activity.id}/join`, { token: guest.token });
    await t.table.update(keys.activity(hidden.body.activity.id), { set: { status: 'hidden' } });
    const guestList = await t.call('GET', '/v1/me/activities', { token: guest.token });
    expect(guestList.body.items.map((x: { id: string }) => x.id)).not.toContain(hidden.body.activity.id);
    const orgList = await t.call('GET', '/v1/me/activities', { token: org.token });
    expect(orgList.body.items.map((x: { id: string }) => x.id)).toContain(hidden.body.activity.id);
    expect((await t.call('POST', `/v1/activities/${hidden.body.activity.id}/cancel`, { token: org.token })).status).toBe(409);
  });
});

describe('moderation', () => {
  it('restores only hidden content and resets the report count after a decision', async () => {
    const t = setup();
    const author = await t.user('author_x');
    const reporters = await Promise.all(['r_one', 'r_two', 'r_three', 'r_four'].map((n) => t.user(n)));
    const admin = await t.user('mod_two');
    await t.makeAdmin(admin.id);
    const post = await t.call('POST', '/v1/posts', { token: author.token, body: { body: 'borderline post about parking' } });
    const target = { targetType: 'post', targetId: post.body.post.id, reason: 'spam' };
    for (const r of reporters.slice(0, 3)) await t.call('POST', '/v1/reports', { token: r.token, body: target });
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: reporters[3]!.token })).status).toBe(404);

    const queue = await t.call('GET', '/v1/admin/reports', { token: admin.token });
    const restore = await t.call('POST', `/v1/admin/reports/${queue.body.items[0].id}/resolve`, {
      token: admin.token,
      body: { action: 'restore_content' },
    });
    expect(restore.status).toBe(200);
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: reporters[3]!.token })).status).toBe(200);

    // One new report does not re-hide restored content, and earlier reporters may report again.
    expect((await t.call('POST', '/v1/reports', { token: reporters[3]!.token, body: target })).status).toBe(201);
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: reporters[3]!.token })).status).toBe(200);
    const reReport = await t.call('POST', '/v1/reports', { token: reporters[0]!.token, body: target });
    expect(reReport.status).toBe(201);
    expect(reReport.body.duplicate).toBeUndefined();
  });

  it('refuses to restore removed content', async () => {
    const t = setup();
    const author = await t.user('author_y');
    const reporter = await t.user('reporter_y');
    const admin = await t.user('mod_three');
    await t.makeAdmin(admin.id);
    const post = await t.call('POST', '/v1/posts', { token: author.token, body: { body: 'clearly against the rules' } });
    const target = { targetType: 'post', targetId: post.body.post.id, reason: 'harassment' };
    await t.call('POST', '/v1/reports', { token: reporter.token, body: target });
    let queue = await t.call('GET', '/v1/admin/reports', { token: admin.token });
    await t.call('POST', `/v1/admin/reports/${queue.body.items[0].id}/resolve`, { token: admin.token, body: { action: 'remove_content' } });
    await t.call('POST', '/v1/reports', { token: reporter.token, body: target });
    queue = await t.call('GET', '/v1/admin/reports', { token: admin.token });
    const restore = await t.call('POST', `/v1/admin/reports/${queue.body.items[0].id}/resolve`, {
      token: admin.token,
      body: { action: 'restore_content' },
    });
    expect(restore.status).toBe(409);
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: reporter.token })).status).toBe(404);
  });

  it('takes moderation powers away from a suspended admin', async () => {
    const t = setup();
    const admin = await t.user('mod_four');
    await t.makeAdmin(admin.id);
    expect((await t.call('GET', '/v1/admin/reports', { token: admin.token })).status).toBe(200);
    await t.table.update(keys.user(admin.id), { set: { status: 'suspended' } });
    expect((await t.call('GET', '/v1/admin/reports', { token: admin.token })).status).toBe(403);
  });
});

describe('profiles and circles', () => {
  it('hides suspended profiles and applies profile visibility to the activity list', async () => {
    const t = setup();
    const owner = await t.user('quiet_one', { visibility: 'private' });
    const other = await t.user('curious');
    await t.call('POST', '/v1/activities', { token: owner.token, body: activityBody(t.nowIso()) });
    expect((await t.call('GET', `/v1/users/${owner.username}/activities`, { token: other.token })).body.items).toHaveLength(0);
    expect((await t.call('GET', `/v1/users/${owner.username}/activities`, { token: owner.token })).body.items).toHaveLength(1);

    await t.table.update(keys.user(owner.id), { set: { status: 'suspended' } });
    expect((await t.call('GET', `/v1/users/${owner.username}`, { token: other.token })).status).toBe(404);
    expect((await t.call('GET', `/v1/users/${owner.username}/posts`, { token: other.token })).status).toBe(404);
  });

  it('keeps rules on partial circle updates, rejects empty ones, and counts a member leaving once', async () => {
    const t = setup();
    const owner = await t.user('circle_owner');
    const member = await t.user('circle_member');
    const circle = await t.call('POST', '/v1/circles', {
      token: owner.token,
      body: { name: 'Apex Runners', description: 'Easy pace', visibility: 'public', interests: ['running'], rules: [], location: { cell: CARY, areaLabel: 'Apex, NC' } },
    });
    const id = circle.body.circle.id;
    expect((await t.call('PATCH', `/v1/circles/${id}`, { token: owner.token, body: {} })).status).toBe(400);
    await t.call('PATCH', `/v1/circles/${id}`, { token: owner.token, body: { rules: ['Be kind'] } });
    const descOnly = await t.call('PATCH', `/v1/circles/${id}`, { token: owner.token, body: { description: 'Easy pace, all welcome' } });
    expect(descOnly.status).toBe(200);
    expect(descOnly.body.circle.rules).toEqual(['Be kind']);
    await t.call('POST', `/v1/circles/${id}/join`, { token: member.token });
    const before = (await t.table.get(keys.circle(id)))?.memberCount;
    await Promise.all([1, 2].map(() => t.call('DELETE', `/v1/circles/${id}/join`, { token: member.token })));
    expect((await t.table.get(keys.circle(id)))?.memberCount).toBe(Number(before) - 1);
  });

  it('treats a hidden circle as unavailable for its posts too', async () => {
    const t = setup();
    const owner = await t.user('circle_host');
    const circle = await t.call('POST', '/v1/circles', {
      token: owner.token,
      body: { name: 'Durham Board Gamers', description: 'Weekly', visibility: 'public', interests: ['board-games'], rules: [], location: { cell: CARY, areaLabel: 'Durham, NC' } },
    });
    await t.table.update(keys.circle(circle.body.circle.id), { set: { status: 'hidden' } });
    expect((await t.call('GET', `/v1/circles/${circle.body.circle.id}/posts`)).status).toBe(404);
  });

  it('drops saved posts the saver can no longer open: private-circle posts after leaving, and unpublished posts', async () => {
    const t = setup();
    const owner = await t.user('private_host');
    const member = await t.user('private_saver');
    const circle = await t.call('POST', '/v1/circles', {
      token: owner.token,
      body: { name: 'Cary Night Owls', description: 'Members only', visibility: 'private', interests: ['hiking'], rules: [], location: { cell: CARY, areaLabel: 'Cary, NC' } },
    });
    const circleId = circle.body.circle.id;
    expect((await t.call('POST', `/v1/circles/${circleId}/join`, { token: member.token })).body.membership).toBe('pending');
    expect((await t.call('POST', `/v1/circles/${circleId}/members/${member.id}/approve`, { token: owner.token })).status).toBe(200);

    const secret = await t.call('POST', '/v1/posts', { token: owner.token, body: { body: 'Members-only gate code is on the board', circleId } });
    const open = await t.call('POST', '/v1/posts', { token: owner.token, body: { body: 'Public trail cleanup this Sunday' } });
    const later = await t.call('POST', '/v1/posts', { token: owner.token, body: { body: 'Reported post awaiting review' } });
    for (const p of [secret, open, later]) {
      expect(p.status).toBe(201);
      expect((await t.call('PUT', `/v1/posts/${p.body.post.id}/save`, { token: member.token })).status).toBe(200);
    }
    expect((await t.call('GET', '/v1/me/saved', { token: member.token })).body.items).toHaveLength(3);

    await t.table.update(keys.post(later.body.post.id), { set: { status: 'hidden' } });
    await t.call('DELETE', `/v1/circles/${circleId}/join`, { token: member.token });
    expect((await t.call('GET', `/v1/posts/${secret.body.post.id}`, { token: member.token })).status).toBe(404);

    const saved = await t.call('GET', '/v1/me/saved', { token: member.token });
    expect(saved.status).toBe(200);
    expect(saved.body.items.map((p: { id: string }) => p.id)).toEqual([open.body.post.id]);
    expect(JSON.stringify(saved.body)).not.toContain('gate code');
  });
});
