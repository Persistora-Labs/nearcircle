import type { Deps } from '../context';
import { conflict, notFound } from '../lib/errors';
import { keys, listPk } from '../store/keys';
import { isConditionFailed, type Item, type QuerySpec } from '../store/table';
import { GEO_ATTRS, peopleIndexUpdate, tokenDeletes, writeAll } from './indexing';
import type { ActivityItem, CircleItem, MemberItem, PostItem, PrivateItem, UserItem } from './model';

export async function queryAll(deps: Deps, spec: QuerySpec, max = 10_000): Promise<Item[]> {
  const out: Item[] = [];
  let startAfter: Record<string, string> | undefined;
  do {
    const page = await deps.table.query({ ...spec, limit: 200, ...(startAfter ? { startAfter } : {}) });
    out.push(...page.items);
    startAfter = page.lastKey;
  } while (startAfter && out.length < max);
  return out.slice(0, max);
}

const STRIP_INDEXES = [...GEO_ATTRS, 'gsi3pk', 'gsi3sk', 'gsi4pk', 'gsi4sk', 'gsi5pk', 'gsi5sk'];

/** gsi3 list of accounts whose purge was requested and has not finished (sort key: request time). */
export const PENDING_PURGES_PK = 'PURGES#PENDING';

export type PurgeResult = 'purged' | 'already-purged' | 'not-requested';

/*
 * Account deletion has two steps (docs/runbooks/account-deletion-and-data-requests.md):
 *
 *   1. tombstoneAccount, in the DELETE /me request: one conditional write marks the account
 *      deleted. From then on the auth middleware (and its identity cache), every content list and
 *      every profile lookup treat it as gone.
 *   2. purgeAccount, from the purge queue (SQS in AWS, inline locally): removes the data. Every
 *      step is idempotent and finished work drops out of the lists the steps read, so a failure
 *      anywhere is completed by running it again. SQS retries it; after repeated failures the
 *      message waits in the dead-letter queue (alarmed) for a fix and redrive.
 */

/**
 * Step 1. Marks the account deleted, takes it out of people discovery, and lists it under
 * PENDING_PURGES_PK. Returns `undo` for when the purge cannot be queued (nothing purged yet).
 */
export async function tombstoneAccount(deps: Deps, uid: string): Promise<{ undo: () => Promise<void> }> {
  const user = (await deps.table.get(keys.user(uid))) as UserItem | undefined;
  if (!user || user.status === 'deleted') throw notFound('Account not found');
  const requestedAt = deps.now().toISOString();
  try {
    await deps.table.update(
      keys.user(uid),
      {
        set: { status: 'deleted', purgeRequestedAt: requestedAt, gsi3pk: PENDING_PURGES_PK, gsi3sk: `${requestedAt}#${uid}` },
        remove: ['gsi1pk', 'gsi1sk'],
      },
      // A concurrent suspend/reinstate or second delete must not be overwritten.
      { attr: 'status', op: '=', value: user.status },
    );
  } catch (e) {
    if (isConditionFailed(e)) throw conflict('Your account changed while it was being deleted. Try again.', 'retry');
    throw e;
  }
  return {
    async undo() {
      const people = peopleIndexUpdate(user);
      await deps.table.update(
        keys.user(uid),
        { set: { status: user.status, ...people.set }, remove: ['purgeRequestedAt', 'gsi3pk', 'gsi3sk'] },
        { attr: 'purgeRequestedAt', op: '=', value: requestedAt },
      );
    },
  };
}

/**
 * Step 2. Deletes or anonymizes everything tied to a tombstoned account; safe to run any number
 * of times. Refuses accounts without a tombstone. The last write replaces the tombstone with the
 * final anonymized record, which also takes the account off the pending list.
 * Kept: aggregate counters and the pseudonymous audit trail.
 */
export async function purgeAccount(deps: Deps, uid: string): Promise<PurgeResult> {
  const user = (await deps.table.get(keys.user(uid))) as UserItem | undefined;
  if (!user || user.status !== 'deleted') return 'not-requested';
  if (!user.purgeRequestedAt) return 'already-purged';
  const now = deps.now();

  // Posts: images first, then the post is emptied and leaves every index (and so the POSTS list).
  const posts = (await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'POSTS') })) as PostItem[];
  await deleteMedia(deps, posts.flatMap((p) => p.imageKeys));
  await writeAll(
    deps,
    posts.map((p) => ({
      update: keys.post(p.id),
      spec: { set: { status: 'removed', body: '', hashtags: [], imageKeys: [] }, remove: STRIP_INDEXES },
    })),
  );

  // Comments → body erased.
  const comments = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'COMMENTS') });
  await writeAll(
    deps,
    comments.map((c) => ({
      update: { pk: c.pk, sk: c.sk },
      spec: { set: { status: 'removed', body: '' }, remove: ['gsi3pk', 'gsi3sk'] },
    })),
  );

  // Organized activities → cancelled and removed from discovery.
  const organized = (await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'ORGANIZED') })) as ActivityItem[];
  await writeAll(
    deps,
    organized.map((a) => ({
      update: keys.activity(a.id),
      spec: { set: { status: 'cancelled' }, remove: STRIP_INDEXES },
    })),
  );

  // Joined activities → leave (keeps counts right for everyone else).
  const joined = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'JOINED') });
  for (const j of joined) {
    const activityId = String(j.activityId);
    await deps.table.transact([
      { delete: keys.participant(activityId, uid) },
      { update: keys.activity(activityId), spec: { add: { participantCount: -1 } } },
    ]);
  }

  // Circle memberships; owned circles are handed over (or archived) before the membership goes.
  const memberships = (await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'CIRCLES') })) as MemberItem[];
  const pendingMemberships = (await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'CIRCLE_REQUESTS') })) as MemberItem[];
  for (const m of [...memberships, ...pendingMemberships]) {
    if (m.role === 'owner') await handOverCircle(deps, uid, m.circleId);
    await deps.table.transact([
      { delete: keys.circleMember(m.circleId, uid) },
      ...(m.status === 'active' ? [{ update: keys.circle(m.circleId), spec: { add: { memberCount: -1 } } }] : []),
    ]);
  }

  // Follow edges in both directions, with counters. If the other account no longer exists there
  // is no counter to fix; any other error fails the attempt so it is retried, not half-applied.
  const dropEdge = (edge: Item) => async (e: unknown) => {
    if (!isConditionFailed(e)) throw e;
    await deps.table.delete({ pk: edge.pk, sk: edge.sk });
  };
  const following = await queryAll(deps, { pk: `USER#${uid}`, sk: { beginsWith: 'FOLLOWS#' } });
  for (const f of following) {
    const followee = String(f.sk).slice('FOLLOWS#'.length);
    await deps.table
      .transact([
        { delete: { pk: f.pk, sk: f.sk } },
        { update: keys.user(followee), spec: { add: { followerCount: -1 } }, condition: { exists: 'pk' } },
      ])
      .catch(dropEdge(f));
  }
  const followers = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'FOLLOWERS') });
  for (const f of followers) {
    await deps.table
      .transact([
        { delete: { pk: f.pk, sk: f.sk } },
        { update: keys.user(String(f.follower)), spec: { add: { followingCount: -1 } }, condition: { exists: 'pk' } },
      ])
      .catch(dropEdge(f));
  }

  // Reactions (and their counters).
  const reactions = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'REACTIONS') });
  for (const r of reactions) {
    const postId = String(r.pk).slice('POST#'.length);
    await deps.table.transact([
      { delete: { pk: r.pk, sk: r.sk } },
      { update: keys.post(postId), spec: { add: { [`rc_${r.reaction}`]: -1, reactionTotal: -1 } } },
    ]);
  }

  // Sign-in identity, before the private item below: that item is the only record of which
  // identity to remove. The identity provider goes first; the mapping last, so the person cannot
  // sign up again with this identity until it is gone (POST /session answers "still deleting").
  const priv = (await deps.table.get(keys.userPrivate(uid))) as PrivateItem | undefined;
  if (priv) {
    const identityKey = keys.identity(priv.provider, priv.subject);
    const mapping = await deps.table.get(identityKey);
    // A mapping to another account means an earlier attempt finished here and the person has
    // since signed up again with the same identity: it is theirs now, so leave it alone.
    if (!mapping || mapping.uid === uid) {
      await deps.identityAdmin.deleteIdentity({ provider: priv.provider, subject: priv.subject });
      if (mapping) await deps.table.delete(identityKey, { attr: 'uid', op: '=', value: uid });
    }
  }

  // Everything else under the account (private item, saves, blocks, notifications, ...), other
  // people's blocks of it, and its search tokens.
  const own = await queryAll(deps, { pk: `USER#${uid}` });
  const blockedBy = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'BLOCKEDBY') });
  await writeAll(deps, [
    ...tokenDeletes('USER', uid, user.tokens),
    ...blockedBy.map((b) => ({ delete: { pk: b.pk, sk: b.sk } })),
    ...own.filter((i) => i.sk !== 'PROFILE').map((i) => ({ delete: { pk: i.pk, sk: i.sk } })),
  ]);

  await deleteMedia(deps, user.avatarKey ? [user.avatarKey] : []);

  // Hold the username for 30 days (impersonation protection), then it frees up via TTL.
  if (user.username) {
    await deps.table.put({
      ...keys.username(user.username),
      type: 'username',
      uid: null,
      releasedAt: now.toISOString(),
      ttl: Math.floor(now.getTime() / 1000) + 30 * 86400,
    });
  }

  // Final record: replaces the tombstone (dropping purgeRequestedAt and the pending-list entry).
  await deps.table.put({
    ...keys.user(uid),
    type: 'user',
    id: uid,
    username: '',
    displayName: '',
    bio: '',
    avatarKey: null,
    interests: [],
    areaLabel: null,
    cell: null,
    status: 'deleted',
    role: 'user',
    onboarded: false,
    settings: user.settings,
    followerCount: 0,
    followingCount: 0,
    createdAt: user.createdAt,
    deletedAt: user.purgeRequestedAt,
  });
  return 'purged';
}

/**
 * Ownership moves to a moderator or the longest-standing member; with nobody left the circle is
 * archived. Skipped when an earlier attempt already handed it over, so a retry never makes a
 * second owner.
 */
async function handOverCircle(deps: Deps, uid: string, circleId: string): Promise<void> {
  const circle = (await deps.table.get(keys.circle(circleId))) as CircleItem | undefined;
  if (!circle || circle.ownerId !== uid) return;
  const members = (await queryAll(deps, { pk: `CIRCLE#${circleId}`, sk: { beginsWith: 'MEMBER#' } })) as MemberItem[];
  const successor =
    members.find((x) => x.uid !== uid && x.status === 'active' && x.role === 'moderator') ??
    members.filter((x) => x.uid !== uid && x.status === 'active').sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))[0];
  if (successor) {
    await deps.table.transact([
      { update: keys.circleMember(circleId, successor.uid), spec: { set: { role: 'owner' } } },
      { update: keys.circle(circleId), spec: { set: { ownerId: successor.uid } }, condition: { attr: 'ownerId', op: '=', value: uid } },
    ]);
  } else {
    await writeAll(deps, [
      { update: keys.circle(circleId), spec: { set: { status: 'archived' }, remove: STRIP_INDEXES } },
      ...tokenDeletes('CIRCLE', circleId, circle.tokens),
    ]);
  }
}

/** Deletes media objects, 10 at a time. Errors propagate so the purge attempt is retried. */
async function deleteMedia(deps: Deps, mediaKeys: string[]): Promise<void> {
  for (let i = 0; i < mediaKeys.length; i += 10) {
    await Promise.all(mediaKeys.slice(i, i + 10).map((k) => deps.media.delete(k)));
  }
}
