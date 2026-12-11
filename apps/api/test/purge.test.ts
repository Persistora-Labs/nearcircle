import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deps, PurgeQueue } from '../src/context';
import { PENDING_PURGES_PK, purgeAccount } from '../src/domain/accounts';
import { handlePurgeMessages, isSqsEvent, purgeMessage } from '../src/domain/purge-queue';
import { keys } from '../src/store/keys';
import type { Table } from '../src/store/table';
import { CARY, activityBody, setup } from './helpers';

/** Captures purge requests instead of running them, like SQS before the worker picks them up. */
function manualQueue() {
  const queued: string[] = [];
  const queue: PurgeQueue = { mode: 'sqs', enqueue: async (uid) => void queued.push(uid) };
  return { queue, queued };
}

/** Deps whose `k`-th side effect (table write, media delete, identity delete) fails once. */
function failOnce(deps: Deps, k: number) {
  let n = 0;
  let fired = false;
  const step = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      n++;
      if (n === k && !fired) {
        fired = true;
        throw new Error(`injected failure at side effect ${k}`);
      }
      return fn(...args);
    };
  const t = deps.table;
  const table: Table = {
    get: t.get.bind(t),
    batchGet: t.batchGet.bind(t),
    query: t.query.bind(t),
    put: step(t.put.bind(t)),
    update: step(t.update.bind(t)),
    delete: step(t.delete.bind(t)),
    transact: step(t.transact.bind(t)),
  };
  return {
    deps: {
      ...deps,
      table,
      media: { ...deps.media, delete: step(deps.media.delete.bind(deps.media)) },
      identityAdmin: { deleteIdentity: step(deps.identityAdmin.deleteIdentity.bind(deps.identityAdmin)) },
    } as Deps,
    fired: () => fired,
  };
}

const AVATAR = 'avatars/leaver.webp';
const IMAGE = 'posts/leaver/1.webp';

/** An account with something in every purge step, tombstoned with its purge still queued. */
async function deletionPending() {
  const t = setup();
  const leaver = await t.user('leaver');
  const stayer = await t.user('stayer');
  const third = await t.user('third');
  const { queue, queued } = manualQueue();
  t.deps.purgeQueue = queue;

  const post = await t.call('POST', '/v1/posts', { token: leaver.token, body: { body: 'soon to be gone #bye' } });
  const postId = post.body.post.id as string;
  await t.table.update(keys.post(postId), { set: { imageKeys: [IMAGE] } });
  await t.table.update(keys.user(leaver.id), { set: { avatarKey: AVATAR } });
  for (const key of [IMAGE, AVATAR]) await t.media.put(key, new Uint8Array([1]), 'image/webp');

  const theirs = await t.call('POST', '/v1/posts', { token: stayer.token, body: { body: 'a post to react to' } });
  await t.call('PUT', `/v1/posts/${theirs.body.post.id}/reaction`, { token: leaver.token, body: { type: 'like' } });
  await t.call('POST', `/v1/posts/${theirs.body.post.id}/comments`, { token: leaver.token, body: { body: 'nice one' } });
  await t.call('POST', `/v1/users/${stayer.id}/follow`, { token: leaver.token });
  await t.call('POST', `/v1/users/${leaver.id}/follow`, { token: stayer.token });
  const act = await t.call('POST', '/v1/activities', { token: stayer.token, body: activityBody(t.nowIso()) });
  await t.call('POST', `/v1/activities/${act.body.activity.id}/join`, { token: leaver.token });
  await t.call('POST', '/v1/activities', { token: leaver.token, body: activityBody(t.nowIso(), { title: 'Leaver hosts a run' }) });
  const circle = await t.call('POST', '/v1/circles', {
    token: leaver.token,
    body: { name: 'Leaver Club', description: 'x', visibility: 'public', interests: ['tech'], location: { cell: CARY, areaLabel: 'Cary, NC' } },
  });
  const circleId = circle.body.circle.id as string;
  for (const p of [stayer, third]) await t.call('POST', `/v1/circles/${circleId}/join`, { token: p.token });
  // A moderator is preferred over the longest-standing member, so a repeated hand-over would
  // pick someone else and make a second owner.
  const promote = await t.call('PUT', `/v1/circles/${circleId}/members/${third.id}/role`, { token: leaver.token, body: { role: 'moderator' } });
  expect(promote.status).toBe(200);
  await t.call('POST', `/v1/users/${third.id}/block`, { token: leaver.token });

  const priv = await t.table.get(keys.userPrivate(leaver.id));
  const identity = { provider: String(priv?.provider), subject: String(priv?.subject) };
  expect((await t.call('GET', '/v1/me', { token: leaver.token })).status).toBe(200); // warms the identity cache
  const del = await t.call('DELETE', '/v1/me', { token: leaver.token, body: { confirm: 'leaver' } });
  expect(del.status).toBe(200);
  expect(queued).toEqual([leaver.id]);
  return { t, leaver, stayer, third, identity, postId, theirPostId: theirs.body.post.id as string, activityId: act.body.activity.id as string, circleId };
}

/** Everything a finished purge guarantees, checked through the API and the table. */
async function expectFullyPurged(w: Awaited<ReturnType<typeof deletionPending>>) {
  const { t, leaver, stayer, third } = w;
  const user = await t.table.get(keys.user(leaver.id));
  expect(user).toMatchObject({ status: 'deleted', username: '', displayName: '', avatarKey: null });
  expect(user?.purgeRequestedAt).toBeUndefined();
  expect(user?.gsi3pk).toBeUndefined();
  expect((await t.table.query({ index: 'gsi3', pk: PENDING_PURGES_PK })).items).toHaveLength(0);
  expect((await t.table.query({ pk: `USER#${leaver.id}` })).items.map((i) => i.sk)).toEqual(['PROFILE']);
  expect(t.media.files.has(IMAGE)).toBe(false);
  expect(t.media.files.has(AVATAR)).toBe(false);
  expect(t.deleted).toContain(w.identity.subject);
  expect(await t.table.get(keys.identity(w.identity.provider, w.identity.subject))).toBeUndefined();

  expect((await t.call('GET', `/v1/posts/${w.postId}`, { token: stayer.token })).status).toBe(404);
  const theirs = await t.call('GET', `/v1/posts/${w.theirPostId}`, { token: stayer.token });
  expect(theirs.body.post.reactionCounts).toEqual({});
  const profile = await t.call('GET', '/v1/users/stayer', { token: stayer.token });
  expect(profile.body.profile).toMatchObject({ followerCount: 0, followingCount: 0 });
  const activity = await t.call('GET', `/v1/activities/${w.activityId}`, { token: stayer.token });
  expect(activity.body.activity.participantCount).toBe(1);

  // Ownership moved exactly once: one owner, and the circle agrees.
  const members = (await t.table.query({ pk: `CIRCLE#${w.circleId}`, sk: { beginsWith: 'MEMBER#' } })).items;
  const owners = members.filter((m) => m.role === 'owner');
  expect(owners.map((m) => m.uid)).toEqual([third.id]);
  expect(await t.table.get(keys.circle(w.circleId))).toMatchObject({ ownerId: third.id, memberCount: 2, status: 'active' });

  expect((await t.call('GET', '/v1/usernames/leaver/available')).body.available).toBe(false);
}

describe('account deletion is resumable (#32)', () => {
  // Injected failures are logged by design; keep the test output readable.
  beforeEach(() => {
    for (const level of ['error', 'warn', 'info'] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('the tombstone hides the account at once; the queued purge finishes it', async () => {
    const w = await deletionPending();
    const { t, leaver, stayer } = w;

    // Purge not run yet: the account is already gone for everyone, including its own cached identity.
    expect((await t.call('GET', '/v1/me', { token: leaver.token })).status).toBe(401);
    expect((await t.call('GET', '/v1/users/leaver', { token: stayer.token })).status).toBe(404);
    expect((await t.call('GET', `/v1/posts/${w.postId}`, { token: stayer.token })).status).toBe(404);
    expect((await t.call('GET', '/v1/search?type=people&q=leaver', { token: stayer.token })).body.items).toEqual([]);
    expect((await t.call('GET', '/v1/tags/bye', { token: stayer.token })).body.items).toEqual([]);
    const again = await t.call('POST', '/v1/session', { token: leaver.token });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('deletion_pending');
    expect((await t.table.query({ index: 'gsi3', pk: PENDING_PURGES_PK })).items.map((i) => i.id)).toEqual([leaver.id]);

    const result = await handlePurgeMessages(t.deps, [{ messageId: 'm1', body: purgeMessage(leaver.id) }]);
    expect(result.batchItemFailures).toEqual([]);
    await expectFullyPurged(w);

    // A redelivered message is harmless, and the identity is free for a brand-new account.
    expect(await purgeAccount(t.deps, leaver.id)).toBe('already-purged');
    const fresh = await t.call('POST', '/v1/session', { token: leaver.token });
    expect(fresh.status).toBe(201);
    expect(fresh.body.me.id).not.toBe(leaver.id);
  });

  it('a failure at any step is retried to completion with nothing left behind', async () => {
    let k = 1;
    for (; k < 200; k++) {
      const w = await deletionPending();
      const flaky = failOnce(w.t.deps, k);
      const message = [{ messageId: `m${k}`, body: purgeMessage(w.leaver.id) }];
      const first = await handlePurgeMessages(flaky.deps, message);
      if (!flaky.fired()) {
        // k is past the last side effect: every earlier k failed somewhere and still finished.
        expect(first.batchItemFailures).toEqual([]);
        await expectFullyPurged(w);
        break;
      }
      expect(first.batchItemFailures).toEqual([{ itemIdentifier: `m${k}` }]);
      // Still hidden between attempts.
      expect((await w.t.call('GET', '/v1/users/leaver', { token: w.stayer.token })).status).toBe(404);
      const retry = await handlePurgeMessages(flaky.deps, message);
      expect(retry.batchItemFailures).toEqual([]);
      await expectFullyPurged(w);
    }
    expect(k).toBeGreaterThan(15); // the scenario reaches every purge step (17 side effects today)
  });

  it('when the purge cannot be queued, the tombstone is undone and nothing is removed', async () => {
    const t = setup();
    const leaver = await t.user('leaver');
    const stayer = await t.user('stayer');
    t.deps.purgeQueue = { mode: 'sqs', enqueue: async () => { throw new Error('SQS unavailable'); } };
    const del = await t.call('DELETE', '/v1/me', { token: leaver.token, body: { confirm: 'leaver' } });
    expect(del.status).toBe(503);
    expect((await t.call('GET', '/v1/me', { token: leaver.token })).status).toBe(200);
    expect((await t.call('GET', '/v1/users/leaver', { token: stayer.token })).status).toBe(200);
    const people = await t.call('GET', '/v1/discover/people', { token: stayer.token });
    expect(people.body.items.map((p: any) => p.username)).toContain('leaver');
    expect((await t.table.query({ index: 'gsi3', pk: PENDING_PURGES_PK })).items).toHaveLength(0);
  });

  it('the worker never purges an account without a tombstone and drops malformed messages', async () => {
    const t = setup();
    const active = await t.user('active');
    const result = await handlePurgeMessages(t.deps, [
      { messageId: 'a', body: purgeMessage(active.id) },
      { messageId: 'b', body: 'not json' },
      { messageId: 'c', body: JSON.stringify({ type: 'account.purge', uid: '../../etc' }) },
    ]);
    expect(result.batchItemFailures).toEqual([]);
    expect(await purgeAccount(t.deps, active.id)).toBe('not-requested');
    expect((await t.call('GET', '/v1/me', { token: active.token })).status).toBe(200);
  });

  it('the Lambda entry point tells SQS batches from API requests', () => {
    expect(isSqsEvent({ Records: [{ eventSource: 'aws:sqs', messageId: 'm', body: '{}' }] })).toBe(true);
    expect(isSqsEvent({ version: '2.0', routeKey: '$default', rawPath: '/v1/me', requestContext: { http: { method: 'GET' } } })).toBe(false);
    expect(isSqsEvent({ Records: [] })).toBe(false);
    expect(isSqsEvent({ Records: [{ eventSource: 'aws:s3' }] })).toBe(false);
    expect(isSqsEvent(null)).toBe(false);
  });

  it('an admin cannot reinstate an account that is being deleted', async () => {
    const w = await deletionPending();
    const admin = await w.t.user('reviewer');
    await w.t.makeAdmin(admin.id);
    const res = await w.t.call('POST', `/v1/admin/users/${w.leaver.id}/status`, { token: admin.token, body: { status: 'active' } });
    expect(res.status).toBe(404);
    expect(await w.t.table.get(keys.user(w.leaver.id))).toMatchObject({ status: 'deleted' });
  });
});
