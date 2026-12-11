import type { Deps } from '../context';
import { keys, listPk } from '../store/keys';
import type { Item, QuerySpec } from '../store/table';
import { GEO_ATTRS, tokenDeletes, writeAll } from './indexing';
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

/**
 * Deletes or anonymizes everything tied to an account. Runs inline for the MVP; at scale the
 * same function becomes an SQS-driven worker (see docs/runbooks/account-deletion-and-data-requests.md).
 * Kept: aggregate counters and the pseudonymous audit trail.
 */
export async function purgeAccount(deps: Deps, uid: string): Promise<void> {
  const now = deps.now();
  const nowIso = now.toISOString();
  const user = (await deps.table.get(keys.user(uid))) as UserItem | undefined;
  if (!user) return;
  const priv = (await deps.table.get(keys.userPrivate(uid))) as PrivateItem | undefined;
  const mediaToDelete: string[] = user.avatarKey ? [user.avatarKey] : [];

  // Posts → removed and dropped from every index.
  const posts = (await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'POSTS') })) as PostItem[];
  for (const p of posts) mediaToDelete.push(...p.imageKeys);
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

  // Circle memberships; ownership moves to a moderator or the longest-standing member.
  const memberships = (await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'CIRCLES') })) as MemberItem[];
  const pendingMemberships = (await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'CIRCLE_REQUESTS') })) as MemberItem[];
  for (const m of [...memberships, ...pendingMemberships]) {
    if (m.role === 'owner') {
      const members = (await queryAll(deps, { pk: `CIRCLE#${m.circleId}`, sk: { beginsWith: 'MEMBER#' } })) as MemberItem[];
      const successor =
        members.find((x) => x.uid !== uid && x.status === 'active' && x.role === 'moderator') ??
        members
          .filter((x) => x.uid !== uid && x.status === 'active')
          .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))[0];
      if (successor) {
        await deps.table.transact([
          { update: keys.circleMember(m.circleId, successor.uid), spec: { set: { role: 'owner' } } },
          { update: keys.circle(m.circleId), spec: { set: { ownerId: successor.uid } } },
        ]);
      } else {
        const circle = (await deps.table.get(keys.circle(m.circleId))) as CircleItem | undefined;
        await writeAll(deps, [
          { update: keys.circle(m.circleId), spec: { set: { status: 'archived' }, remove: STRIP_INDEXES } },
          ...tokenDeletes('CIRCLE', m.circleId, circle?.tokens),
        ]);
      }
    }
    await deps.table.transact([
      { delete: keys.circleMember(m.circleId, uid) },
      ...(m.status === 'active'
        ? [{ update: keys.circle(m.circleId), spec: { add: { memberCount: -1 } } }]
        : []),
    ]);
  }

  // Follow edges in both directions, with counters.
  const following = await queryAll(deps, { pk: `USER#${uid}`, sk: { beginsWith: 'FOLLOWS#' } });
  for (const f of following) {
    const followee = String(f.sk).slice('FOLLOWS#'.length);
    await deps.table.transact([
      { delete: { pk: f.pk, sk: f.sk } },
      { update: keys.user(followee), spec: { add: { followerCount: -1 } }, condition: { exists: 'pk' } },
    ]).catch(() => deps.table.delete({ pk: f.pk, sk: f.sk }));
  }
  const followers = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'FOLLOWERS') });
  for (const f of followers) {
    await deps.table.transact([
      { delete: { pk: f.pk, sk: f.sk } },
      { update: keys.user(String(f.follower)), spec: { add: { followingCount: -1 } }, condition: { exists: 'pk' } },
    ]).catch(() => deps.table.delete({ pk: f.pk, sk: f.sk }));
  }

  // Reactions (and their counters), saves, blocks, notifications.
  const reactions = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'REACTIONS') });
  for (const r of reactions) {
    const postId = String(r.pk).slice('POST#'.length);
    await deps.table.transact([
      { delete: { pk: r.pk, sk: r.sk } },
      { update: keys.post(postId), spec: { add: { [`rc_${r.reaction}`]: -1, reactionTotal: -1 } } },
    ]);
  }
  const own = await queryAll(deps, { pk: `USER#${uid}` });
  const blockedBy = await queryAll(deps, { index: 'gsi3', pk: listPk(uid, 'BLOCKEDBY') });
  const ownDeletes = own.filter((i) => i.sk !== 'PROFILE').map((i) => ({ pk: i.pk, sk: i.sk }));
  await writeAll(deps, [
    ...ownDeletes.map((k) => ({ delete: k })),
    ...blockedBy.map((b) => ({ delete: { pk: b.pk, sk: b.sk } })),
    ...tokenDeletes('USER', uid, user.tokens),
    ...(priv ? [{ delete: keys.identity(priv.provider, priv.subject) }] : []),
  ]);

  // Hold the username for 30 days (impersonation protection), then it frees up via TTL.
  if (user.username) {
    await deps.table.put({
      ...keys.username(user.username),
      type: 'username',
      uid: null,
      releasedAt: nowIso,
      ttl: Math.floor(now.getTime() / 1000) + 30 * 86400,
    });
  }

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
    deletedAt: nowIso,
  });

  if (priv) await deps.identityAdmin.deleteIdentity({ provider: priv.provider, subject: priv.subject });
  await Promise.all(mediaToDelete.map((k) => deps.media.delete(k).catch(() => undefined)));
}
