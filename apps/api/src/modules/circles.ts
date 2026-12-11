import { randomBytes } from 'node:crypto';
import { LIMITS, PEOPLE_CELL_PRECISION, circleInputSchema, searchTokens, slugify } from '@nearcircle/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { type AppEnv, type Deps, parse } from '../context';
import { activeMembership, isModerator, loadCircle, queryOrigin } from '../domain/access';
import { queryAll } from '../domain/accounts';
import { geoQuery } from '../domain/geoquery';
import { geoAttrs, notify, tokenPuts } from '../domain/indexing';
import type { ActivityItem, CircleItem, MemberItem, PostItem, UserItem } from '../domain/model';
import { activityViews, circleViews, loadBlockSet, loadUsers, postViews, userSummary, withVisibleOwners } from '../domain/views';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { audit, idempotent, newAccountFactor, rateLimit } from '../lib/guards';
import { newId } from '../lib/ids';
import { viewerOf } from '../http/middleware';
import { pageSize, radiusKm } from '../http/params';
import { ALL_CIRCLES_PK, circleListPk, keys, listPk } from '../store/keys';
import { isConditionFailed } from '../store/table';

const memberListAttrs = (uid: string, status: 'active' | 'pending', joinedAt: string, circleId: string) => ({
  gsi3pk: listPk(uid, status === 'active' ? 'CIRCLES' : 'CIRCLE_REQUESTS'),
  gsi3sk: `${joinedAt}#${circleId}`,
});

export function circlesRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.post('/circles', async (c) => {
    const v = viewerOf(c, { write: true });
    const input = parse(circleInputSchema, await c.req.json());
    const now = deps.now();
    let location = input.location === 'area' ? undefined : input.location;
    if (input.location === 'area') {
      const u = (await deps.table.get(keys.user(v.uid))) as UserItem | undefined;
      if (!u?.cell || !u.areaLabel) throw badRequest('Set your area first', { location: 'required' });
      location = { cell: u.cell, areaLabel: u.areaLabel.replace(/^Near /, '') };
    }
    await rateLimit(deps, 'circle', v.uid, newAccountFactor(v.createdAt, now));
    const result = await idempotent(deps, v.uid, c.req.header('idempotency-key'), async () => {
      const id = newId(now.getTime());
      const createdAt = now.toISOString();
      // Circles sit at an area (~5 km), not a point.
      const cell = location ? location.cell.slice(0, PEOPLE_CELL_PRECISION) : null;
      const tokens = searchTokens(input.name, ...input.interests);
      const base = slugify(input.name);
      for (let attempt = 0; attempt < 6; attempt++) {
        const slug = attempt === 0 ? base : attempt < 5 ? `${base}-${attempt + 1}` : `${base}-${randomBytes(3).toString('hex')}`;
        const circle: CircleItem = {
          ...keys.circle(id),
          type: 'circle',
          id,
          slug,
          name: input.name,
          description: input.description,
          visibility: input.visibility,
          interests: input.interests,
          rules: input.rules,
          cell,
          areaLabel: location?.areaLabel ?? null,
          memberCount: 1,
          ownerId: v.uid,
          status: 'active',
          createdAt,
          tokens,
          ...geoAttrs('CIRCLE', cell, id),
          gsi4pk: ALL_CIRCLES_PK,
          gsi4sk: id,
        };
        try {
          await deps.table.transact([
            { put: { ...keys.circleSlug(slug), type: 'slug', circleId: id }, condition: { notExists: 'pk' } },
            { put: circle, condition: { notExists: 'pk' } },
            {
              put: {
                ...keys.circleMember(id, v.uid),
                type: 'circle_member',
                circleId: id,
                uid: v.uid,
                role: 'owner',
                status: 'active',
                joinedAt: createdAt,
                ...memberListAttrs(v.uid, 'active', createdAt, id),
              },
            },
            ...tokenPuts('CIRCLE', id, tokens),
          ]);
          const [view] = await circleViews(deps, v, [circle]);
          return { circle: view };
        } catch (e) {
          if (!isConditionFailed(e)) throw e;
        }
      }
      throw conflict('Could not reserve a link for this circle, try another name');
    });
    return c.json(result, 201);
  });

  r.get('/circles/nearby', async (c) => {
    const viewer = c.get('viewer');
    const size = pageSize(c, 20);
    const radius = radiusKm(c, 25);
    const interest = c.req.query('interest');
    const accept = (i: Record<string, unknown>) => {
      const ci = i as CircleItem;
      return ci.status === 'active' && (!interest || ci.interests.includes(interest));
    };
    let items: CircleItem[];
    let next: string | null = null;
    const after = deps.cursors.decode<string>('circles', c.req.query('cursor'));
    if (radius === 'global') {
      const page = await deps.table.query({
        index: 'gsi4',
        pk: ALL_CIRCLES_PK,
        forward: false,
        limit: size * 2,
        ...(after ? { sk: { lt: after } } : {}),
      });
      items = (page.items as CircleItem[]).filter(accept).slice(0, size);
      const last = items[items.length - 1];
      next = page.lastKey && last ? deps.cursors.encode('circles', last.id) : null;
    } else {
      const res = await geoQuery(deps, {
        type: 'CIRCLE',
        originCell: queryOrigin(viewer, c.req.query('place')),
        radiusKm: radius,
        forward: false,
        pageSize: size,
        accept,
        ...(after ? { after } : {}),
      });
      items = res.items as CircleItem[];
      next = res.next ? deps.cursors.encode('circles', res.next) : null;
    }
    // After the cursor is fixed, so hidden owners shorten a page without moving the cursor.
    items = await withVisibleOwners(deps, viewer?.uid, items, (ci) => ci.ownerId);
    items.sort((a, b) => b.memberCount - a.memberCount);
    return c.json({ items: await circleViews(deps, viewer, items), cursor: next });
  });

  r.get('/me/circles', async (c) => {
    const v = viewerOf(c);
    const memberships = await queryAll(deps, { index: 'gsi3', pk: listPk(v.uid, 'CIRCLES') }, 200);
    const circles = (await deps.table.batchGet(memberships.map((m) => keys.circle(String(m.circleId))))) as CircleItem[];
    return c.json({ items: await circleViews(deps, v, circles.filter((x) => x.status === 'active')) });
  });

  r.get('/circles/:slug', async (c) => {
    const viewer = c.get('viewer');
    const slugItem = await deps.table.get(keys.circleSlug(c.req.param('slug').toLowerCase()));
    if (!slugItem) throw notFound('Circle not found');
    const circle = await loadCircle(deps, String(slugItem.circleId));
    if (circle.status === 'hidden' && viewer?.role !== 'admin') throw notFound('Circle not found');
    const [view] = await circleViews(deps, viewer, [circle]);
    const owner = (await loadUsers(deps, [circle.ownerId])).get(circle.ownerId);
    return c.json({ circle: view, owner: userSummary(deps, owner) });
  });

  async function memberOrPublic(circle: CircleItem, uid: string | undefined) {
    const m = await activeMembership(deps, circle.id, uid);
    if (circle.visibility === 'private' && !m) throw forbidden('This circle is private. Request to join to see its posts.');
    return m;
  }

  r.get('/circles/:id/posts', async (c) => {
    const viewer = c.get('viewer');
    const circle = await loadCircle(deps, c.req.param('id'));
    await memberOrPublic(circle, viewer?.uid);
    const after = deps.cursors.decode<string>('circle-posts', c.req.query('cursor'));
    const page = await deps.table.query({
      index: 'gsi5',
      pk: circleListPk(circle.id, 'POSTS'),
      forward: false,
      limit: 20,
      ...(after ? { sk: { lt: after } } : {}),
    });
    const published = (page.items as PostItem[]).filter((p) => p.status === 'published');
    const posts = await withVisibleOwners(deps, viewer?.uid, published, (p) => p.authorId);
    const last = page.items[page.items.length - 1];
    return c.json({
      items: await postViews(deps, viewer, posts),
      cursor: page.lastKey && last ? deps.cursors.encode('circle-posts', String(last.gsi5sk)) : null,
    });
  });

  r.get('/circles/:id/activities', async (c) => {
    const viewer = c.get('viewer');
    const circle = await loadCircle(deps, c.req.param('id'));
    await memberOrPublic(circle, viewer?.uid);
    const floor = new Date(deps.now().getTime() - 2 * 3600_000).toISOString();
    const page = await deps.table.query({ index: 'gsi5', pk: circleListPk(circle.id, 'ACTS'), sk: { gte: floor }, limit: 30 });
    const scheduled = (page.items as ActivityItem[]).filter((a) => a.status === 'scheduled');
    const acts = await withVisibleOwners(deps, viewer?.uid, scheduled, (a) => a.organizerId);
    return c.json({ items: await activityViews(deps, viewer, acts) });
  });

  r.post('/circles/:id/join', async (c) => {
    const v = viewerOf(c, { write: true });
    const circle = await loadCircle(deps, c.req.param('id'));
    if (circle.status !== 'active') throw conflict('This circle is not accepting members');
    const blocks = await loadBlockSet(deps, v.uid);
    if (blocks.has(circle.ownerId)) throw notFound('Circle not found');
    await rateLimit(deps, 'join', v.uid);
    const now = deps.now().toISOString();
    const status = circle.visibility === 'private' ? 'pending' : 'active';
    try {
      await deps.table.transact([
        {
          put: {
            ...keys.circleMember(circle.id, v.uid),
            type: 'circle_member',
            circleId: circle.id,
            uid: v.uid,
            role: 'member',
            status,
            joinedAt: now,
            ...memberListAttrs(v.uid, status, now, circle.id),
          },
          condition: { notExists: 'pk' },
        },
        ...(status === 'active' ? [{ update: keys.circle(circle.id), spec: { add: { memberCount: 1 } } }] : []),
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
      const m = (await deps.table.get(keys.circleMember(circle.id, v.uid))) as MemberItem | undefined;
      return c.json({ membership: m?.status === 'pending' ? 'pending' : (m?.role ?? 'member') });
    }
    await notify(deps, circle.ownerId, {
      kind: 'circle_join',
      actorId: v.uid,
      text: status === 'pending' ? `asked to join ${circle.name}` : `joined ${circle.name}`,
      link: `/c/${circle.slug}`,
    });
    return c.json({ membership: status === 'pending' ? 'pending' : 'member' });
  });

  r.delete('/circles/:id/join', async (c) => {
    const v = viewerOf(c, { write: true });
    const circleId = c.req.param('id');
    const m = (await deps.table.get(keys.circleMember(circleId, v.uid))) as MemberItem | undefined;
    if (!m) return c.json({ membership: 'none' });
    if (m.role === 'owner') throw badRequest('Owners need to hand the circle to someone else before leaving');
    try {
      await deps.table.transact([
        { delete: keys.circleMember(circleId, v.uid), condition: { exists: 'pk' } },
        ...(m.status === 'active' ? [{ update: keys.circle(circleId), spec: { add: { memberCount: -1 } } }] : []),
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e; // a concurrent leave already counted
    }
    return c.json({ membership: 'none' });
  });

  r.get('/circles/:id/members', async (c) => {
    const v = viewerOf(c);
    const circle = await loadCircle(deps, c.req.param('id'));
    const me = await memberOrPublic(circle, v.uid);
    const members = (await queryAll(deps, { pk: `CIRCLE#${circle.id}`, sk: { beginsWith: 'MEMBER#' } }, 1000)) as MemberItem[];
    const blocks = await loadBlockSet(deps, v.uid);
    const showPending = isModerator(me);
    const visible = members.filter((m) => (m.status === 'active' || showPending) && !blocks.has(m.uid));
    const users = await loadUsers(deps, visible.map((m) => m.uid));
    return c.json({
      items: visible
        .map((m) => ({ ...userSummary(deps, users.get(m.uid)), role: m.role, status: m.status }))
        .filter((u) => u.id !== 'deleted'),
    });
  });

  async function requireMod(circleId: string, uid: string, ownerOnly = false) {
    const m = await activeMembership(deps, circleId, uid);
    if (ownerOnly ? m?.role !== 'owner' : !isModerator(m)) throw forbidden('Circle moderators only');
    return m!;
  }

  r.post('/circles/:id/members/:uid/approve', async (c) => {
    const v = viewerOf(c, { write: true });
    const circle = await loadCircle(deps, c.req.param('id'));
    await requireMod(circle.id, v.uid);
    const target = (await deps.table.get(keys.circleMember(circle.id, c.req.param('uid')))) as MemberItem | undefined;
    if (!target || target.status !== 'pending') throw notFound('Request not found');
    const now = deps.now().toISOString();
    await deps.table.transact([
      {
        update: keys.circleMember(circle.id, target.uid),
        spec: { set: { status: 'active', joinedAt: now, ...memberListAttrs(target.uid, 'active', now, circle.id) } },
        condition: { attr: 'status', op: '=', value: 'pending' },
      },
      { update: keys.circle(circle.id), spec: { add: { memberCount: 1 } } },
    ]);
    await notify(deps, target.uid, { kind: 'circle_join', actorId: v.uid, text: `approved your request to join ${circle.name}`, link: `/c/${circle.slug}` });
    return c.json({ status: 'active' });
  });

  r.delete('/circles/:id/members/:uid', async (c) => {
    const v = viewerOf(c, { write: true });
    const circle = await loadCircle(deps, c.req.param('id'));
    await requireMod(circle.id, v.uid);
    const target = (await deps.table.get(keys.circleMember(circle.id, c.req.param('uid')))) as MemberItem | undefined;
    if (!target) throw notFound('Member not found');
    if (target.role === 'owner') throw forbidden('The owner cannot be removed');
    try {
      await deps.table.transact([
        { delete: keys.circleMember(circle.id, target.uid), condition: { exists: 'pk' } },
        ...(target.status === 'active' ? [{ update: keys.circle(circle.id), spec: { add: { memberCount: -1 } } }] : []),
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
    }
    await audit(deps, { actor: v.uid, action: 'circle.remove_member', targetType: 'user', targetId: target.uid, meta: { circleId: circle.id } });
    return c.json({ removed: true });
  });

  r.put('/circles/:id/members/:uid/role', async (c) => {
    const v = viewerOf(c, { write: true });
    const { role } = parse(z.object({ role: z.enum(['moderator', 'member']) }), await c.req.json());
    const circle = await loadCircle(deps, c.req.param('id'));
    await requireMod(circle.id, v.uid, true);
    const target = await activeMembership(deps, circle.id, c.req.param('uid'));
    if (!target || target.role === 'owner') throw notFound('Member not found');
    await deps.table.update(keys.circleMember(circle.id, target.uid), { set: { role } });
    return c.json({ role });
  });

  r.patch('/circles/:id', async (c) => {
    const v = viewerOf(c, { write: true });
    const input = parse(
      z.object({
        description: circleInputSchema.shape.description.optional(),
        rules: circleInputSchema.shape.rules.unwrap().optional(), // unwrap: the create default ([]) must not wipe rules on a partial update
      }),
      await c.req.json(),
    );
    const circle = await loadCircle(deps, c.req.param('id'));
    await requireMod(circle.id, v.uid);
    if (input.rules && input.rules.length > LIMITS.circleRulesMax) throw badRequest('Too many rules');
    const changes = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
    if (Object.keys(changes).length === 0) throw badRequest('Nothing to update');
    const updated = (await deps.table.update(keys.circle(circle.id), { set: changes })) as CircleItem;
    const [view] = await circleViews(deps, v, [updated]);
    return c.json({ circle: view });
  });

  return r;
}
