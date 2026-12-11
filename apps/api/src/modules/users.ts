import {
  DEFAULT_SETTINGS,
  type PublicProfile,
  locationInputSchema,
  onboardingSchema,
  profileUpdateSchema,
  settingsSchema,
} from '@nearcircle/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { type AppEnv, type Deps, parse } from '../context';
import { queryAll, tombstoneAccount } from '../domain/accounts';
import { notify, peopleIndexUpdate, tokenDiff, tokenPuts, userTokens, writeAll } from '../domain/indexing';
import type { ActivityItem, PostItem, PrivateItem, UserItem } from '../domain/model';
import {
  activityViews,
  loadBlockSet,
  loadUsers,
  meView,
  postViews,
  userSummary,
} from '../domain/views';
import { MEDIA_KEY } from '../lib/media';
import { issueDevToken } from '../lib/auth';
import { ApiError, badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { audit, rateLimit } from '../lib/guards';
import { newId } from '../lib/ids';
import { clientIp, viewerOf } from '../http/middleware';
import { keys, listPk } from '../store/keys';
import { isConditionFailed } from '../store/table';

const TERMS_VERSION = '2026-12-draft';

export function ageOn(birthDate: string, now: Date): number {
  const [y, m, d] = birthDate.split('-').map(Number) as [number, number, number];
  let age = now.getUTCFullYear() - y;
  if ((now.getUTCMonth() + 1) * 100 + now.getUTCDate() < m * 100 + d) age--;
  return age;
}

export async function getUserByUsername(deps: Deps, username: string): Promise<UserItem | undefined> {
  const mapping = await deps.table.get(keys.username(username.toLowerCase()));
  if (!mapping?.uid) return undefined;
  const u = (await deps.table.get(keys.user(String(mapping.uid)))) as UserItem | undefined;
  return u && u.status !== 'deleted' ? u : undefined;
}

export function usersRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  // ---- Sign-in -------------------------------------------------------------------------------

  /** Local development sign-in. The route does not exist unless AUTH_MODE=dev (never deployed). */
  if (deps.config.authMode === 'dev') {
    r.post('/auth/dev/login', async (c) => {
      const { email } = parse(z.object({ email: z.email().max(254) }), await c.req.json());
      await rateLimit(deps, 'devLogin', clientIp(c));
      return c.json({ token: await issueDevToken(deps.config, email) });
    });
  }

  /** Creates the account record on first sign-in; returns the current account. */
  r.post('/session', async (c) => {
    const identity = c.get('identity');
    if (!identity) throw new ApiError(401, 'unauthorized', 'Sign in to continue');
    const existing = c.get('viewer');
    if (existing) {
      const u = (await deps.table.get(keys.user(existing.uid))) as UserItem;
      return c.json({ me: meView(deps, u), created: false });
    }
    const now = deps.now().toISOString();
    const uid = newId();
    // Referral attribution: a username from a share link. Ignored unless it names an existing account.
    const body = (await c.req.json().catch(() => ({}))) as { ref?: unknown };
    let referredBy: string | undefined;
    if (typeof body.ref === 'string' && /^[a-z0-9._]{3,24}$/.test(body.ref)) {
      const owner = await deps.table.get(keys.username(body.ref));
      if (owner?.uid && typeof owner.ttl !== 'number') referredBy = String(owner.uid);
    }
    const user: UserItem = {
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
      status: 'active',
      role: 'user',
      onboarded: false,
      settings: DEFAULT_SETTINGS,
      followerCount: 0,
      followingCount: 0,
      createdAt: now,
    };
    const priv: PrivateItem = {
      ...keys.userPrivate(uid),
      type: 'private',
      uid,
      provider: identity.provider,
      subject: identity.subject,
      ...(identity.provider === 'dev' && identity.email ? { email: identity.email } : {}),
      ...(referredBy ? { referredBy } : {}),
      ageVerified: false,
    };
    try {
      await deps.table.transact([
        { put: { ...keys.identity(identity.provider, identity.subject), type: 'identity', uid }, condition: { notExists: 'pk' } },
        { put: user, condition: { notExists: 'pk' } },
        { put: priv },
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
      // The identity is taken. Either a parallel first sign-in, or this person's previous account
      // is tombstoned and its purge has not removed the identity mapping yet.
      const mapping = await deps.table.get(keys.identity(identity.provider, identity.subject));
      const previous = mapping ? ((await deps.table.get(keys.user(String(mapping.uid)))) as UserItem | undefined) : undefined;
      if (previous?.status === 'deleted') {
        throw conflict('Your previous account is still being deleted. Try again in a few minutes.', 'deletion_pending');
      }
      throw conflict('Account is being created, try again', 'retry');
    }
    await audit(deps, { actor: uid, action: 'account.create', ip: clientIp(c), meta: { provider: identity.provider, referred: Boolean(referredBy) } });
    return c.json({ me: meView(deps, user), created: true }, 201);
  });

  // ---- Current account ---------------------------------------------------------------------

  r.get('/me', async (c) => {
    const v = viewerOf(c, { onboarded: false });
    const u = (await deps.table.get(keys.user(v.uid))) as UserItem;
    return c.json({ me: meView(deps, u) });
  });

  r.post('/me/onboarding', async (c) => {
    const v = viewerOf(c, { onboarded: false, write: true });
    if (v.onboarded) throw conflict('Your profile is already set up');
    const input = parse(onboardingSchema, await c.req.json());
    const now = deps.now();
    const priv = (await deps.table.get(keys.userPrivate(v.uid))) as PrivateItem | undefined;
    if (priv?.ageBlockedAt) throw new ApiError(403, 'age_restricted', 'NearCircle is for adults 18 and older.');
    const age = ageOn(input.birthDate, now);
    if (age < 18 || age > 120) {
      // The birth date itself is never stored; only the outcome of the check.
      await deps.table.update(keys.userPrivate(v.uid), { set: { ageBlockedAt: now.toISOString() } });
      throw new ApiError(403, 'age_restricted', 'NearCircle is for adults 18 and older.');
    }
    const settings = { ...DEFAULT_SETTINGS, ...input.settings };
    const next = {
      username: input.username,
      displayName: input.displayName,
      bio: input.bio ?? '',
      interests: input.interests,
      cell: input.location.cell,
      areaLabel: input.location.areaLabel,
      settings,
      onboarded: true,
      status: 'active' as const,
    };
    const tokens = userTokens(next);
    const people = peopleIndexUpdate({ id: v.uid, ...next });
    const nowSec = Math.floor(now.getTime() / 1000);
    try {
      await deps.table.transact([
        {
          put: { ...keys.username(input.username), type: 'username', uid: v.uid, createdAt: now.toISOString() },
          condition: { or: [{ notExists: 'pk' }, { attr: 'ttl', op: '<', value: nowSec }] },
        },
        {
          update: keys.user(v.uid),
          spec: { set: { ...next, tokens, ...people.set }, ...(people.remove ? { remove: people.remove } : {}) },
          condition: { attr: 'onboarded', op: '=', value: false },
        },
        {
          update: keys.userPrivate(v.uid),
          spec: { set: { ageVerified: true, termsAcceptedAt: now.toISOString(), termsVersion: TERMS_VERSION } },
        },
        ...tokenPuts('USER', v.uid, tokens),
      ]);
    } catch (e) {
      if (isConditionFailed(e)) throw new ApiError(409, 'username_taken', 'That username is taken', { username: 'That username is taken' });
      throw e;
    }
    const u = (await deps.table.get(keys.user(v.uid))) as UserItem;
    return c.json({ me: meView(deps, u) });
  });

  r.get('/usernames/:name/available', async (c) => {
    const name = c.req.param('name').toLowerCase();
    const parsed = onboardingSchema.shape.username.safeParse(name);
    if (!parsed.success) return c.json({ available: false, reason: parsed.error.issues[0]?.message ?? 'Invalid' });
    const item = await deps.table.get(keys.username(name));
    const nowSec = Math.floor(deps.now().getTime() / 1000);
    const free = !item || (typeof item.ttl === 'number' && item.ttl < nowSec);
    return c.json({ available: free, reason: free ? null : 'That username is taken' });
  });

  r.patch('/me', async (c) => {
    const v = viewerOf(c, { write: true });
    const input = parse(profileUpdateSchema, await c.req.json());
    if (input.avatarKey && (!MEDIA_KEY.test(input.avatarKey) || !input.avatarKey.startsWith(`avatars/${v.uid}/`))) {
      throw badRequest('Invalid avatar');
    }
    const u = (await deps.table.get(keys.user(v.uid))) as UserItem;
    const next = { ...u, ...input };
    const tokens = userTokens(next);
    await writeAll(deps, tokenDiff('USER', v.uid, u.tokens, tokens));
    const updated = (await deps.table.update(keys.user(v.uid), {
      set: { ...input, tokens },
    })) as UserItem;
    if (input.avatarKey !== undefined && u.avatarKey && u.avatarKey !== input.avatarKey) {
      await deps.media.delete(u.avatarKey).catch(() => undefined);
    }
    return c.json({ me: meView(deps, updated) });
  });

  r.put('/me/location', async (c) => {
    const v = viewerOf(c, { write: true });
    const input = parse(locationInputSchema, await c.req.json());
    await rateLimit(deps, 'location', v.uid);
    const u = (await deps.table.get(keys.user(v.uid))) as UserItem;
    const people = peopleIndexUpdate({ ...u, cell: input.cell });
    const updated = (await deps.table.update(keys.user(v.uid), {
      set: { cell: input.cell, areaLabel: input.areaLabel, locationUpdatedAt: deps.now().toISOString(), ...people.set },
      ...(people.remove ? { remove: people.remove } : {}),
    })) as UserItem;
    return c.json({ me: meView(deps, updated) });
  });

  r.delete('/me/location', async (c) => {
    const v = viewerOf(c, { write: true });
    const updated = (await deps.table.update(keys.user(v.uid), {
      set: { cell: null, areaLabel: null },
      remove: ['gsi1pk', 'gsi1sk'],
    })) as UserItem;
    return c.json({ me: meView(deps, updated) });
  });

  r.put('/me/settings', async (c) => {
    const v = viewerOf(c, { write: true });
    const settings = parse(settingsSchema, await c.req.json());
    const u = (await deps.table.get(keys.user(v.uid))) as UserItem;
    const next = { ...u, settings };
    const tokens = userTokens(next);
    const people = peopleIndexUpdate(next);
    await writeAll(deps, tokenDiff('USER', v.uid, u.tokens, tokens));
    const updated = (await deps.table.update(keys.user(v.uid), {
      set: { settings, tokens, ...people.set },
      ...(people.remove ? { remove: people.remove } : {}),
    })) as UserItem;
    return c.json({ me: meView(deps, updated) });
  });

  // ---- Profiles ----------------------------------------------------------------------------

  r.get('/users/:username', async (c) => {
    const viewer = c.get('viewer');
    const u = await getUserByUsername(deps, c.req.param('username'));
    if (!u || !u.onboarded) throw notFound('Profile not found');
    if (u.status !== 'active' && viewer?.uid !== u.id && viewer?.role !== 'admin') throw notFound('Profile not found');
    const blocks = await loadBlockSet(deps, viewer?.uid);
    const isSelf = viewer?.uid === u.id;
    const blocked = blocks.has(u.id);
    const vis = u.settings.profileVisibility;
    const full = isSelf || (!blocked && (vis === 'public' || (vis === 'members' && Boolean(viewer))));
    const following = viewer && !isSelf ? await deps.table.get(keys.follow(viewer.uid, u.id)) : undefined;
    const profile: PublicProfile = {
      ...userSummary(deps, u),
      bio: full ? u.bio : '',
      interests: full ? u.interests : [],
      areaLabel: full && u.settings.showArea ? u.areaLabel : null,
      joinedAt: u.createdAt.slice(0, 7),
      followerCount: full ? u.followerCount : 0,
      followingCount: full ? u.followingCount : 0,
      isFollowing: Boolean(following),
      isSelf,
      isBlocked: blocked,
      visibility: full ? 'full' : 'limited',
    };
    return c.json({ profile, canFollow: !isSelf && !blocked && u.settings.allowFollows && Boolean(viewer) });
  });

  r.get('/users/:username/posts', async (c) => {
    const viewer = c.get('viewer');
    const u = await getUserByUsername(deps, c.req.param('username'));
    if (!u) throw notFound('Profile not found');
    if (u.status !== 'active' && viewer?.uid !== u.id && viewer?.role !== 'admin') throw notFound('Profile not found');
    const blocks = await loadBlockSet(deps, viewer?.uid);
    const vis = u.settings.profileVisibility;
    const isSelf = viewer?.uid === u.id;
    if (!isSelf && (blocks.has(u.id) || vis === 'private' || (vis === 'members' && !viewer))) {
      return c.json({ items: [], cursor: null });
    }
    const after = deps.cursors.decode<string>('user-posts', c.req.query('cursor'));
    const page = await deps.table.query({
      index: 'gsi3',
      pk: listPk(u.id, 'POSTS'),
      forward: false,
      limit: 20,
      ...(after ? { sk: { lt: after } } : {}),
    });
    const posts = (page.items as PostItem[]).filter((p) => p.status === 'published' && p.visibility === 'public');
    const last = page.items[page.items.length - 1];
    return c.json({
      items: await postViews(deps, viewer, posts),
      cursor: page.lastKey && last ? deps.cursors.encode('user-posts', String(last.gsi3sk)) : null,
    });
  });

  r.get('/users/:username/activities', async (c) => {
    const viewer = c.get('viewer');
    const u = await getUserByUsername(deps, c.req.param('username'));
    if (!u) throw notFound('Profile not found');
    if (u.status !== 'active' && viewer?.uid !== u.id && viewer?.role !== 'admin') throw notFound('Profile not found');
    const blocks = await loadBlockSet(deps, viewer?.uid);
    const vis = u.settings.profileVisibility;
    if (viewer?.uid !== u.id && (blocks.has(u.id) || vis === 'private' || (vis === 'members' && !viewer))) {
      return c.json({ items: [], cursor: null });
    }
    const floor = new Date(deps.now().getTime() - 2 * 3600_000).toISOString();
    const page = await deps.table.query({ index: 'gsi3', pk: listPk(u.id, 'ORGANIZED'), sk: { gte: floor }, limit: 20 });
    const acts = (page.items as ActivityItem[]).filter((a) => a.status === 'scheduled' && a.visibility === 'public');
    return c.json({ items: await activityViews(deps, viewer, acts), cursor: null });
  });

  // ---- Follow ------------------------------------------------------------------------------

  async function targetUser(id: string): Promise<UserItem> {
    const u = (await deps.table.get(keys.user(id))) as UserItem | undefined;
    if (!u || u.status !== 'active' || !u.onboarded) throw notFound('Profile not found');
    return u;
  }

  r.post('/users/:id/follow', async (c) => {
    const v = viewerOf(c, { write: true });
    const target = await targetUser(c.req.param('id'));
    if (target.id === v.uid) throw badRequest('You cannot follow yourself');
    const blocks = await loadBlockSet(deps, v.uid);
    if (blocks.has(target.id) || !target.settings.allowFollows) throw forbidden('You cannot follow this account');
    await rateLimit(deps, 'follow', v.uid);
    const now = deps.now().toISOString();
    try {
      await deps.table.transact([
        {
          put: {
            ...keys.follow(v.uid, target.id),
            type: 'follow',
            follower: v.uid,
            followee: target.id,
            createdAt: now,
            gsi3pk: listPk(target.id, 'FOLLOWERS'),
            gsi3sk: `${now}#${v.uid}`,
          },
          condition: { notExists: 'pk' },
        },
        { update: keys.user(v.uid), spec: { add: { followingCount: 1 } } },
        { update: keys.user(target.id), spec: { add: { followerCount: 1 } } },
      ]);
      await notify(deps, target.id, {
        kind: 'follow',
        actorId: v.uid,
        text: 'started following you',
        link: `/u/${v.username}`,
      });
    } catch (e) {
      if (!isConditionFailed(e)) throw e; // already following: idempotent
    }
    return c.json({ following: true });
  });

  r.delete('/users/:id/follow', async (c) => {
    const v = viewerOf(c, { write: true });
    const id = c.req.param('id');
    try {
      await deps.table.transact([
        { delete: keys.follow(v.uid, id), condition: { exists: 'pk' } },
        { update: keys.user(v.uid), spec: { add: { followingCount: -1 } } },
        { update: keys.user(id), spec: { add: { followerCount: -1 } } },
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
    }
    return c.json({ following: false });
  });

  r.get('/me/following', async (c) => {
    const v = viewerOf(c);
    const items = await queryAll(deps, { pk: `USER#${v.uid}`, sk: { beginsWith: 'FOLLOWS#' } }, 500);
    const users = await loadUsers(deps, items.map((i) => String(i.followee)));
    return c.json({ items: [...users.values()].filter((u) => u.status === 'active').map((u) => userSummary(deps, u)) });
  });

  r.get('/me/followers', async (c) => {
    const v = viewerOf(c);
    const items = await queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'FOLLOWERS') }, 500);
    const users = await loadUsers(deps, items.map((i) => String(i.follower)));
    return c.json({ items: [...users.values()].filter((u) => u.status === 'active').map((u) => userSummary(deps, u)) });
  });

  // ---- Blocking ----------------------------------------------------------------------------

  r.post('/users/:id/block', async (c) => {
    const v = viewerOf(c, { onboarded: false, write: true });
    const id = c.req.param('id');
    if (id === v.uid) throw badRequest('You cannot block yourself');
    const target = (await deps.table.get(keys.user(id))) as UserItem | undefined;
    if (!target) throw notFound('Profile not found');
    await deps.table.put({
      ...keys.block(v.uid, id),
      type: 'block',
      blocker: v.uid,
      blocked: id,
      createdAt: deps.now().toISOString(),
      gsi3pk: listPk(id, 'BLOCKEDBY'),
      gsi3sk: v.uid,
    });
    // Blocking severs follow edges both ways.
    for (const [a, b] of [
      [v.uid, id],
      [id, v.uid],
    ] as const) {
      try {
        await deps.table.transact([
          { delete: keys.follow(a, b), condition: { exists: 'pk' } },
          { update: keys.user(a), spec: { add: { followingCount: -1 } } },
          { update: keys.user(b), spec: { add: { followerCount: -1 } } },
        ]);
      } catch (e) {
        if (!isConditionFailed(e)) throw e;
      }
    }
    await audit(deps, { actor: v.uid, action: 'user.block', targetType: 'user', targetId: id });
    return c.json({ blocked: true });
  });

  r.delete('/users/:id/block', async (c) => {
    const v = viewerOf(c, { onboarded: false, write: true });
    await deps.table.delete(keys.block(v.uid, c.req.param('id')));
    return c.json({ blocked: false });
  });

  r.get('/me/blocks', async (c) => {
    const v = viewerOf(c, { onboarded: false });
    const items = await queryAll(deps, { pk: `USER#${v.uid}`, sk: { beginsWith: 'BLOCK#' } }, 1000);
    const users = await loadUsers(deps, items.map((i) => String(i.blocked)));
    return c.json({
      items: items.map((i) => {
        const u = users.get(String(i.blocked));
        return { ...userSummary(deps, u), id: String(i.blocked) };
      }),
    });
  });

  // ---- Notifications -----------------------------------------------------------------------

  r.get('/notifications', async (c) => {
    const v = viewerOf(c);
    const u = (await deps.table.get(keys.user(v.uid))) as UserItem;
    const page = await deps.table.query({ pk: `USER#${v.uid}`, sk: { beginsWith: 'NOTIF#' }, forward: false, limit: 50 });
    const nowSec = Math.floor(deps.now().getTime() / 1000);
    const live = page.items.filter((n) => typeof n.ttl !== 'number' || n.ttl > nowSec);
    const blocks = await loadBlockSet(deps, v.uid);
    const shown = live.filter((n) => !n.actorId || !blocks.has(String(n.actorId)));
    const users = await loadUsers(deps, shown.flatMap((n) => (n.actorId ? [String(n.actorId)] : [])));
    const readAt = u.notificationsReadAt ?? '';
    return c.json({
      items: shown.map((n) => ({
        id: String(n.sk).slice('NOTIF#'.length),
        kind: n.kind,
        actor: n.actorId ? userSummary(deps, users.get(String(n.actorId))) : null,
        text: n.text,
        link: n.link,
        createdAt: n.createdAt,
        read: String(n.createdAt) <= readAt,
      })),
      unread: shown.filter((n) => String(n.createdAt) > readAt).length,
    });
  });

  r.post('/notifications/read', async (c) => {
    const v = viewerOf(c);
    await deps.table.update(keys.user(v.uid), { set: { notificationsReadAt: deps.now().toISOString() } });
    return c.json({ ok: true });
  });

  // ---- Data rights -------------------------------------------------------------------------

  r.get('/me/export', async (c) => {
    const v = viewerOf(c, { onboarded: false });
    await rateLimit(deps, 'export', v.uid);
    const [profile, priv, own, posts, comments, organized, joined, circles, followers, reactions] = await Promise.all([
      deps.table.get(keys.user(v.uid)),
      deps.table.get(keys.userPrivate(v.uid)),
      queryAll(deps, { pk: `USER#${v.uid}` }),
      queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'POSTS') }),
      queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'COMMENTS') }),
      queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'ORGANIZED') }),
      queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'JOINED') }),
      queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'CIRCLES') }),
      queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'FOLLOWERS') }),
      queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'REACTIONS') }),
    ]);
    const strip = (i: Record<string, unknown> | undefined) => {
      if (!i) return null;
      const { pk: _pk, sk: _sk, gsi1pk, gsi1sk, gsi2pk, gsi2sk, gsi3pk, gsi3sk, gsi4pk, gsi4sk, gsi5pk, gsi5sk, tokens, ...rest } = i;
      return rest;
    };
    const p = strip(profile) as Record<string, unknown> | null;
    if (p && typeof p.cell === 'string') p.cell = `${p.cell} (approximate area cell; exact GPS is never stored)`;
    await audit(deps, { actor: v.uid, action: 'account.export', ip: clientIp(c) });
    c.header('Content-Disposition', 'attachment; filename="nearcircle-export.json"');
    return c.json({
      exportedAt: deps.now().toISOString(),
      notice: 'This file contains everything NearCircle stores about your account.',
      profile: p,
      account: strip(priv),
      following: own.filter((i) => String(i.sk).startsWith('FOLLOWS#')).map((i) => i.followee),
      followers: followers.map((i) => i.follower),
      blocked: own.filter((i) => String(i.sk).startsWith('BLOCK#')).map((i) => i.blocked),
      savedPosts: own.filter((i) => String(i.sk).startsWith('SAVE#')).map((i) => i.postId),
      notifications: own.filter((i) => String(i.sk).startsWith('NOTIF#')).map(strip),
      posts: posts.map(strip),
      comments: comments.map(strip),
      activitiesOrganized: organized.map(strip),
      activitiesJoined: joined.map((j) => j.activityId),
      circles: circles.map((m) => ({ circleId: m.circleId, role: m.role, joinedAt: m.joinedAt })),
      reactions: reactions.map((r) => ({ postId: String(r.pk).slice(5), reaction: r.reaction })),
    });
  });

  r.delete('/me', async (c) => {
    const v = viewerOf(c, { onboarded: false });
    const body = parse(z.object({ confirm: z.string() }), await c.req.json());
    const expected = v.username || 'delete';
    if (body.confirm.trim().toLowerCase() !== expected) {
      throw badRequest('Type your username to confirm', { confirm: `Type ${expected} to confirm` });
    }
    await audit(deps, { actor: v.uid, action: 'account.delete', ip: clientIp(c) });
    // Tombstone first: from here the account is gone for every reader. The purge runs from the
    // queue and is retried until it completes (domain/accounts.ts).
    const tombstone = await tombstoneAccount(deps, v.uid);
    try {
      await deps.purgeQueue.enqueue(v.uid);
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'could not queue account purge; tombstone undone', uid: v.uid, error: String(e) }));
      await tombstone.undo();
      throw new ApiError(503, 'unavailable', 'We could not delete your account just now. Nothing was removed. Please try again.');
    }
    return c.json({ deleted: true });
  });

  return r;
}
