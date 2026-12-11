import { createHash } from 'node:crypto';
import {
  INTEREST_IDS,
  PEOPLE_CELL_PRECISION,
  commentInputSchema,
  extractHashtags,
  feedTypeSchema,
  postInputSchema,
  reactionInputSchema,
} from '@nearcircle/shared';
import { Hono } from 'hono';
import { type AppEnv, type Deps, type Viewer, parse } from '../context';
import { queryAll } from '../domain/accounts';
import { activeMembership, isModerator, loadCircle, queryOrigin, viewableActivity, viewablePost } from '../domain/access';
import { geoQuery } from '../domain/geoquery';
import { geoAttrs, notify } from '../domain/indexing';
import type { CommentItem, MemberItem, PostItem, UserItem } from '../domain/model';
import { commentViews, loadBlockSet, postViews, withVisibleOwners } from '../domain/views';
import { MEDIA_KEY } from '../lib/media';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { audit, idempotent, newAccountFactor, rateLimit } from '../lib/guards';
import { isId, newId } from '../lib/ids';
import { viewerOf } from '../http/middleware';
import { pageSize, radiusKm } from '../http/params';
import { circleListPk, globalPostsPk, keys, listPk, prefixEnd } from '../store/keys';
import { type TransactOp, isConditionFailed } from '../store/table';

const HOUR = 3600_000;
const dayOf = (iso: string) => iso.slice(0, 10).replaceAll('-', '');
const monthOf = (iso: string) => iso.slice(0, 7).replace('-', '');

/** Deterministic, explainable ranking: engagement decayed by age (no paid inference). */
export function trendingScore(p: Pick<PostItem, 'reactionTotal' | 'commentCount' | 'createdAt'>, now: Date): number {
  const ageHours = Math.max(0, (now.getTime() - Date.parse(p.createdAt)) / HOUR);
  return (1 + (p.reactionTotal ?? 0) + 2 * (p.commentCount ?? 0)) / (ageHours + 2) ** 1.5;
}

export function postsRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.post('/posts', async (c) => {
    const v = viewerOf(c, { write: true });
    const input = parse(postInputSchema, await c.req.json());
    const now = deps.now();
    for (const key of input.imageKeys) {
      if (!MEDIA_KEY.test(key) || !key.startsWith(`posts/${v.uid}/`)) throw badRequest('Invalid image');
    }
    let visibility: PostItem['visibility'] = 'public';
    let circleGeo: string | null = null;
    if (input.circleId) {
      const circle = await loadCircle(deps, input.circleId);
      if (!(await activeMembership(deps, circle.id, v.uid))) throw forbidden('Join the circle to post');
      visibility = circle.visibility === 'private' ? 'circle' : 'public';
      circleGeo = circle.cell;
    }
    await rateLimit(deps, 'post', v.uid, newAccountFactor(v.createdAt, now));

    // Duplicate-content brake: the same text twice within an hour is almost always spam.
    const bodyHash = createHash('sha256').update(input.body.toLowerCase()).digest('base64url').slice(0, 22);
    const dupKey = { pk: `DUP#${v.uid}`, sk: bodyHash };

    const result = await idempotent(deps, v.uid, c.req.header('idempotency-key'), async () => {
      // Inside the idempotent block, so a retry of a successful request replays its response.
      if (input.body.length >= 20) {
        const dup = await deps.table.get(dupKey);
        if (dup && typeof dup.ttl === 'number' && dup.ttl > now.getTime() / 1000) {
          throw conflict('You just posted this. Try saying something new.', 'duplicate_post');
        }
      }
      const id = newId(now.getTime());
      const user = (await deps.table.get(keys.user(v.uid))) as UserItem;
      const hashtags = extractHashtags(input.body);
      const interests = [
        ...new Set([...input.interests, ...hashtags.filter((t) => (INTEREST_IDS as string[]).includes(t))]),
      ].slice(0, 3);
      // Posts are placed at the author's ~5 km area, never their precise cell (anti-triangulation).
      const cell = input.circleId
        ? circleGeo
        : input.shareLocation && user.cell
          ? user.cell.slice(0, PEOPLE_CELL_PRECISION)
          : null;
      const createdAt = now.toISOString();
      const post: PostItem = {
        ...keys.post(id),
        type: 'post',
        id,
        authorId: v.uid,
        body: input.body,
        bodyHash,
        hashtags,
        interests,
        imageKeys: input.imageKeys,
        cell,
        areaLabel: cell ? (input.circleId ? null : user.areaLabel) : null,
        circleId: input.circleId ?? null,
        visibility,
        status: 'published',
        reactionTotal: 0,
        commentCount: 0,
        createdAt,
        gsi3pk: listPk(v.uid, 'POSTS'),
        gsi3sk: id,
        ...(visibility === 'public' ? geoAttrs('POST', cell, id) : {}),
        ...(input.circleId
          ? { gsi5pk: circleListPk(input.circleId, 'POSTS'), gsi5sk: id }
          : { gsi4pk: globalPostsPk(dayOf(createdAt)), gsi4sk: id }),
      };
      const ops: TransactOp[] = [{ put: post, condition: { notExists: 'pk' } }];
      if (visibility === 'public') {
        for (const t of hashtags) ops.push({ put: { ...keys.tag(t, id), type: 'tag_ref', postId: id } });
        for (const i of interests) ops.push({ put: { ...keys.topic(i, monthOf(createdAt), id), type: 'topic_ref', postId: id } });
      }
      await deps.table.transact(ops);
      if (input.body.length >= 20) await deps.table.put({ ...dupKey, ttl: Math.floor(now.getTime() / 1000) + 3600 });
      const [view] = await postViews(deps, v, [post]);
      return { post: view };
    });
    return c.json(result, 201);
  });

  r.get('/posts/:id', async (c) => {
    const viewer = c.get('viewer');
    const p = await viewablePost(deps, viewer, c.req.param('id'));
    const [view] = await postViews(deps, viewer, [p]);
    return c.json({ post: view });
  });

  r.delete('/posts/:id', async (c) => {
    const v = viewerOf(c, { onboarded: false });
    const p = (await deps.table.get(keys.post(c.req.param('id')))) as PostItem | undefined;
    if (!p || p.status === 'removed') throw notFound('Post not found');
    const canModerate =
      v.role === 'admin' || (p.circleId ? isModerator(await activeMembership(deps, p.circleId, v.uid)) : false);
    if (p.authorId !== v.uid && !canModerate) throw forbidden();
    await removePost(deps, p);
    if (p.authorId === v.uid) {
      await deps.table.update(keys.post(p.id), { set: { body: '', hashtags: [], imageKeys: [], deletedByAuthor: true } });
    } else {
      await audit(deps, { actor: v.uid, action: 'post.remove', targetType: 'post', targetId: p.id });
    }
    return c.json({ removed: true });
  });

  // ---- Reactions and saves -------------------------------------------------------------------

  r.put('/posts/:id/reaction', async (c) => {
    const v = viewerOf(c, { write: true });
    const { type } = parse(reactionInputSchema, await c.req.json());
    const p = await viewablePost(deps, v, c.req.param('id'));
    await rateLimit(deps, 'reaction', v.uid);
    const k = keys.reaction(p.id, v.uid);
    const prev = await deps.table.get(k);
    if (prev?.reaction === type) return c.json({ reaction: type });
    const put = {
      ...k,
      type: 'reaction',
      reaction: type,
      createdAt: deps.now().toISOString(),
      gsi3pk: listPk(v.uid, 'REACTIONS'),
      gsi3sk: p.id,
    };
    try {
      if (prev) {
        await deps.table.transact([
          { put, condition: { attr: 'reaction', op: '=', value: String(prev.reaction) } },
          { update: keys.post(p.id), spec: { add: { [`rc_${prev.reaction}`]: -1, [`rc_${type}`]: 1 } } },
        ]);
      } else {
        await deps.table.transact([
          { put, condition: { notExists: 'pk' } },
          { update: keys.post(p.id), spec: { add: { [`rc_${type}`]: 1, reactionTotal: 1 } } },
        ]);
        await notify(deps, p.authorId, { kind: 'reaction', actorId: v.uid, text: 'reacted to your post', link: `/p/${p.id}` });
      }
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
      throw conflict('Your reaction changed in another tab. Refresh and try again.');
    }
    return c.json({ reaction: type });
  });

  r.delete('/posts/:id/reaction', async (c) => {
    const v = viewerOf(c, { write: true });
    const id = c.req.param('id');
    const prev = await deps.table.get(keys.reaction(id, v.uid));
    if (!prev) return c.json({ reaction: null });
    try {
      await deps.table.transact([
        { delete: keys.reaction(id, v.uid), condition: { attr: 'reaction', op: '=', value: String(prev.reaction) } },
        { update: keys.post(id), spec: { add: { [`rc_${prev.reaction}`]: -1, reactionTotal: -1 } } },
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
    }
    return c.json({ reaction: null });
  });

  r.put('/posts/:id/save', async (c) => {
    const v = viewerOf(c);
    const p = await viewablePost(deps, v, c.req.param('id'));
    const now = deps.now().toISOString();
    await deps.table.put({
      ...keys.save(v.uid, p.id),
      type: 'save',
      postId: p.id,
      savedAt: now,
      gsi3pk: listPk(v.uid, 'SAVED'),
      gsi3sk: `${now}#${p.id}`,
    });
    return c.json({ saved: true });
  });

  r.delete('/posts/:id/save', async (c) => {
    const v = viewerOf(c);
    await deps.table.delete(keys.save(v.uid, c.req.param('id')));
    return c.json({ saved: false });
  });

  r.get('/me/saved', async (c) => {
    const v = viewerOf(c);
    const after = deps.cursors.decode<string>('saved', c.req.query('cursor'));
    const page = await deps.table.query({
      index: 'gsi3',
      pk: listPk(v.uid, 'SAVED'),
      forward: false,
      limit: 20,
      ...(after ? { sk: { lt: after } } : {}),
    });
    const posts = (await deps.table.batchGet(page.items.map((s) => keys.post(String(s.postId))))) as PostItem[];
    const byId = new Map(posts.map((p) => [p.id, p]));
    const saved = page.items.map((s) => byId.get(String(s.postId))).filter((p): p is PostItem => Boolean(p));
    const owned = await withVisibleOwners(deps, v.uid, saved, (p) => p.authorId);
    // Saving grants no access: keep only what viewablePost would still show (published, and
    // circle-only posts while the viewer is an active member). One BatchGet for the memberships.
    const memberships = (await deps.table.batchGet(
      owned.flatMap((p) => (p.visibility === 'circle' && p.circleId ? [keys.circleMember(p.circleId, v.uid)] : [])),
    )) as MemberItem[];
    const activeIn = new Set(memberships.filter((m) => m.status === 'active').map((m) => m.circleId));
    const ordered = owned.filter(
      (p) => p.status === 'published' && (p.visibility === 'public' || (p.circleId !== null && activeIn.has(p.circleId))),
    );
    // The cursor follows the raw page, so filtered-out saves never cause later ones to be skipped.
    const last = page.items[page.items.length - 1];
    return c.json({
      items: await postViews(deps, v, ordered),
      cursor: page.lastKey && last ? deps.cursors.encode('saved', String(last.gsi3sk)) : null,
    });
  });

  // ---- Comments (posts and activities) -------------------------------------------------------

  async function commentParent(kind: string, id: string, viewer: Viewer | null) {
    if (kind === 'posts') {
      const p = await viewablePost(deps, viewer, id);
      return { pk: `POST#${p.id}`, type: 'post' as const, id: p.id, ownerId: p.authorId, circleId: p.circleId, link: `/p/${p.id}`, title: 'your post', open: p.status === 'published' };
    }
    if (kind === 'activities') {
      const a = await viewableActivity(deps, viewer, id);
      return { pk: `ACT#${a.id}`, type: 'activity' as const, id: a.id, ownerId: a.organizerId, circleId: a.circleId, link: `/a/${a.id}`, title: `“${a.title}”`, open: a.status === 'scheduled' };
    }
    throw notFound();
  }

  r.get('/:kind{posts|activities}/:id/comments', async (c) => {
    const viewer = c.get('viewer');
    const parent = await commentParent(c.req.param('kind'), c.req.param('id'), viewer);
    const after = deps.cursors.decode<string>('comments', c.req.query('cursor'));
    const page = await deps.table.query({
      pk: parent.pk,
      sk: after ? { between: [`COMMENT#${after}`, prefixEnd('COMMENT#')] } : { beginsWith: 'COMMENT#' },
      limit: 50,
    });
    let items = page.items as CommentItem[];
    if (after) items = items.filter((i) => i.id !== after);
    const blocks = await loadBlockSet(deps, viewer?.uid);
    items = items.filter((i) => !blocks.has(i.authorId));
    const last = page.items[page.items.length - 1] as CommentItem | undefined;
    return c.json({
      items: await commentViews(deps, items),
      cursor: page.lastKey && last ? deps.cursors.encode('comments', last.id) : null,
    });
  });

  r.post('/:kind{posts|activities}/:id/comments', async (c) => {
    const v = viewerOf(c, { write: true });
    const input = parse(commentInputSchema, await c.req.json());
    const parent = await commentParent(c.req.param('kind'), c.req.param('id'), v);
    if (!parent.open) throw conflict('Comments are closed');
    const blocks = await loadBlockSet(deps, v.uid);
    if (blocks.has(parent.ownerId)) throw notFound();
    await rateLimit(deps, 'comment', v.uid, newAccountFactor(v.createdAt, deps.now()));
    if (input.parentId && !isId(input.parentId)) throw badRequest('Invalid reply target');
    const result = await idempotent(deps, v.uid, c.req.header('idempotency-key'), async () => {
      const now = deps.now();
      const id = newId(now.getTime());
      const comment: CommentItem = {
        ...keys.comment(parent.pk, id),
        type: 'comment',
        id,
        parentType: parent.type,
        parentId: parent.id,
        authorId: v.uid,
        body: input.body,
        replyTo: input.parentId ?? null,
        status: 'published',
        createdAt: now.toISOString(),
        gsi3pk: listPk(v.uid, 'COMMENTS'),
        gsi3sk: id,
      };
      await deps.table.transact([
        { put: comment, condition: { notExists: 'pk' } },
        {
          update: parent.type === 'post' ? keys.post(parent.id) : keys.activity(parent.id),
          spec: { add: { commentCount: 1 } },
          condition: { exists: 'pk' },
        },
      ]);
      await notify(deps, parent.ownerId, { kind: 'comment', actorId: v.uid, text: `commented on ${parent.title}`, link: parent.link });
      const [view] = await commentViews(deps, [comment]);
      return { comment: view };
    });
    return c.json(result, 201);
  });

  r.delete('/:kind{posts|activities}/:id/comments/:commentId', async (c) => {
    const v = viewerOf(c, { onboarded: false });
    const parent = await commentParent(c.req.param('kind'), c.req.param('id'), v);
    const k = keys.comment(parent.pk, c.req.param('commentId'));
    const comment = (await deps.table.get(k)) as CommentItem | undefined;
    if (!comment || comment.status === 'removed') throw notFound('Comment not found');
    const canModerate =
      v.role === 'admin' ||
      parent.ownerId === v.uid ||
      (parent.circleId ? isModerator(await activeMembership(deps, parent.circleId, v.uid)) : false);
    if (comment.authorId !== v.uid && !canModerate) throw forbidden();
    try {
      await deps.table.transact([
        { update: k, spec: { set: { status: 'removed', body: '' } }, condition: { attr: 'status', op: '<>', value: 'removed' } },
        { update: parent.type === 'post' ? keys.post(parent.id) : keys.activity(parent.id), spec: { add: { commentCount: -1 } } },
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e; // already removed by a concurrent request
    }
    return c.json({ removed: true });
  });

  // ---- Feeds ---------------------------------------------------------------------------------

  r.get('/feed', async (c) => {
    const viewer = c.get('viewer');
    let type = parse(feedTypeSchema, c.req.query('type') ?? 'nearby');
    if (type === 'nearby' && c.req.query('radius') === 'global') type = 'global';
    const size = pageSize(c);
    const now = deps.now();
    const blocks = await loadBlockSet(deps, viewer?.uid);
    const ok = (i: Record<string, unknown>) => {
      const p = i as PostItem;
      return p.status === 'published' && p.visibility === 'public' && !blocks.has(p.authorId);
    };

    let posts: PostItem[] = [];
    let next: string | null = null;

    if (type === 'nearby') {
      const radius = radiusKm(c, 25) as number;
      const origin = queryOrigin(viewer, c.req.query('place'));
      const after = deps.cursors.decode<string>('feed-nearby', c.req.query('cursor'));
      const res = await geoQuery(deps, {
        type: 'POST',
        originCell: origin,
        radiusKm: radius,
        forward: false,
        pageSize: size,
        accept: ok,
        ...(after ? { after } : {}),
      });
      posts = res.items as PostItem[];
      next = res.next ? deps.cursors.encode('feed-nearby', res.next) : null;
    } else if (type === 'global') {
      const cur = deps.cursors.decode<{ d: string; after?: string }>('feed-global', c.req.query('cursor'));
      ({ posts, next } = await globalPosts(now, size, ok, cur));
    } else if (type === 'following') {
      const v = viewerOf(c);
      const after = deps.cursors.decode<string>('feed-following', c.req.query('cursor'));
      const followees = await queryAll(deps, { pk: `USER#${v.uid}`, sk: { beginsWith: 'FOLLOWS#' } }, 300);
      const authors = [v.uid, ...followees.map((f) => String(f.followee))];
      const pages = await mapLimit(authors, 10, (a) =>
        deps.table.query({ index: 'gsi3', pk: listPk(a, 'POSTS'), forward: false, limit: size, ...(after ? { sk: { lt: after } } : {}) }),
      );
      // Same horizon rule as geoQuery: never skip rows a full page may be hiding.
      let horizon: string | null = null;
      for (const pg of pages) {
        const last = pg.items[pg.items.length - 1];
        if (pg.items.length === size && last && (horizon === null || String(last.gsi3sk) > horizon)) horizon = String(last.gsi3sk);
      }
      let merged = pages.flatMap((pg) => pg.items).sort((a, b) => String(b.gsi3sk).localeCompare(String(a.gsi3sk)));
      if (horizon) merged = merged.filter((i) => String(i.gsi3sk) >= horizon!);
      const filtered = merged.filter((i) => (i as PostItem).status === 'published' && !blocks.has(String(i.authorId)));
      posts = (filtered.slice(0, size) as PostItem[]).filter((p) => p.visibility === 'public' || p.authorId === v.uid);
      const lastId = filtered.length > size ? filtered[size - 1]?.id : horizon;
      next = lastId ? deps.cursors.encode('feed-following', String(lastId)) : null;
    } else if (type === 'trending') {
      const offset = deps.cursors.decode<number>('feed-trending', c.req.query('cursor')) ?? 0;
      const radius = radiusKm(c, 25);
      let candidates: PostItem[];
      if (radius !== 'global' && (viewer?.cell || c.req.query('place'))) {
        const res = await geoQuery(deps, {
          type: 'POST',
          originCell: queryOrigin(viewer, c.req.query('place')),
          radiusKm: radius,
          forward: false,
          pageSize: 200,
          accept: (i) => ok(i) && now.getTime() - Date.parse(String(i.createdAt)) < 72 * HOUR,
        });
        candidates = res.items as PostItem[];
      } else {
        candidates = (await globalPosts(now, 200, (i) => ok(i) && now.getTime() - Date.parse(String(i.createdAt)) < 48 * HOUR, undefined)).posts;
      }
      candidates.sort((a, b) => trendingScore(b, now) - trendingScore(a, now));
      posts = candidates.slice(offset, offset + size);
      next = candidates.length > offset + size && offset + size < 200 ? deps.cursors.encode('feed-trending', offset + size) : null;
    } else if (type === 'interest') {
      const requested = c.req.query('interest');
      const interests = requested ? [requested] : (viewer?.interests ?? []).slice(0, 5);
      if (interests.some((i) => !(INTEREST_IDS as string[]).includes(i))) throw badRequest('Unknown interest');
      const after = deps.cursors.decode<string>('feed-interest', c.req.query('cursor'));
      const month = monthOf(now.toISOString());
      const prev = monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString());
      const pages = await mapLimit(
        interests.flatMap((i) => [`TOPIC#${i}#${month}`, `TOPIC#${i}#${prev}`]),
        10,
        (pk) => deps.table.query({ pk, forward: false, limit: size, ...(after ? { sk: { lt: after } } : {}) }),
      );
      const ids = [...new Set(pages.flatMap((p) => p.items.map((i) => String(i.postId))))].sort().reverse().slice(0, size);
      const items = (await deps.table.batchGet(ids.map((id) => keys.post(id)))) as PostItem[];
      posts = items.filter(ok).sort((a, b) => b.id.localeCompare(a.id));
      next = ids.length === size ? deps.cursors.encode('feed-interest', ids[ids.length - 1]!) : null;
    }

    posts = await withVisibleOwners(deps, viewer?.uid, posts, (p) => p.authorId, blocks);
    return c.json({ items: await postViews(deps, viewer, posts), cursor: next });
  });

  r.get('/tags/:tag', async (c) => {
    const viewer = c.get('viewer');
    const tag = c.req.param('tag').toLowerCase();
    if (!/^[\p{L}\p{N}_]{2,40}$/u.test(tag)) throw badRequest('Invalid hashtag');
    const after = deps.cursors.decode<string>('tag', c.req.query('cursor'));
    const page = await deps.table.query({ pk: `TAG#${tag}`, forward: false, limit: 20, ...(after ? { sk: { lt: after } } : {}) });
    const published = ((await deps.table.batchGet(page.items.map((i) => keys.post(String(i.postId))))) as PostItem[])
      .filter((p) => p.status === 'published' && p.visibility === 'public')
      .sort((a, b) => b.id.localeCompare(a.id));
    const items = await withVisibleOwners(deps, viewer?.uid, published, (p) => p.authorId);
    const last = page.items[page.items.length - 1];
    return c.json({
      items: await postViews(deps, viewer, items),
      cursor: page.lastKey && last ? deps.cursors.encode('tag', String(last.sk)) : null,
    });
  });

  async function globalPosts(
    now: Date,
    size: number,
    accept: (i: Record<string, unknown>) => boolean,
    cur: { d: string; after?: string } | undefined,
  ): Promise<{ posts: PostItem[]; next: string | null }> {
    const out: PostItem[] = [];
    let day = cur?.d ?? dayOf(now.toISOString());
    let after = cur?.after;
    const oldest = dayOf(new Date(now.getTime() - 14 * 24 * HOUR).toISOString());
    while (day >= oldest) {
      const page = await deps.table.query({
        index: 'gsi4',
        pk: globalPostsPk(day),
        forward: false,
        limit: size * 2,
        ...(after ? { sk: { lt: after } } : {}),
      });
      for (const it of page.items) {
        after = String(it.gsi4sk);
        if (accept(it)) out.push(it as PostItem);
        if (out.length === size) return { posts: out, next: deps.cursors.encode('feed-global', { d: day, after }) };
      }
      if (page.lastKey) continue;
      day = prevDay(day);
      after = undefined;
    }
    return { posts: out, next: null };
  }

  return r;
}

export async function removePost(deps: Deps, p: PostItem): Promise<void> {
  const strip = ['gsi1pk', 'gsi1sk', 'gsi2pk', 'gsi2sk', 'gsi4pk', 'gsi4sk', 'gsi5pk', 'gsi5sk'];
  await deps.table.update(keys.post(p.id), { set: { status: 'removed' }, remove: strip });
  await Promise.all(p.imageKeys.map((k) => deps.media.delete(k).catch(() => undefined)));
}

function prevDay(d: string): string {
  const date = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8))));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10).replaceAll('-', '');
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]!);
      }
    }),
  );
  return out;
}
