import { ACTIVITY_CATEGORY_IDS, CONTENT_CELL_PRECISION, INTEREST_IDS, PEOPLE_CELL_PRECISION, activityInputSchema, cellCenter, searchTokens, snapToCell } from '@nearcircle/shared';
import { Hono } from 'hono';
import { type AppEnv, type Deps, parse } from '../context';
import { activeMembership, loadCircle, queryOrigin, viewableActivity } from '../domain/access';
import { geoQuery } from '../domain/geoquery';
import { GEO_ATTRS, geoAttrs, notify, tokenDeletes, tokenPuts, writeAll } from '../domain/indexing';
import type { ActivityItem, UserItem } from '../domain/model';
import { activityViews, loadBlockSet, loadUsers, userSummary } from '../domain/views';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { idempotent, newAccountFactor, rateLimit } from '../lib/guards';
import { newId } from '../lib/ids';
import { viewerOf } from '../http/middleware';
import { pageSize, radiusKm } from '../http/params';
import { circleListPk, globalActsPk, keys, listPk } from '../store/keys';
import { isConditionFailed } from '../store/table';

const DAY = 86400_000;

export function activitiesRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.post('/activities', async (c) => {
    const v = viewerOf(c, { write: true });
    const input = parse(activityInputSchema, await c.req.json());
    const now = deps.now();
    const startsAt = new Date(input.startsAt);
    if (startsAt.getTime() < now.getTime() + 5 * 60_000) throw badRequest('Pick a start time in the future', { startsAt: 'Must be in the future' });
    if (startsAt.getTime() > now.getTime() + 180 * DAY) throw badRequest('Activities can be planned up to 6 months ahead', { startsAt: 'Too far ahead' });

    let visibility: ActivityItem['visibility'] = 'public';
    if (input.circleId) {
      const circle = await loadCircle(deps, input.circleId);
      if (!(await activeMembership(deps, circle.id, v.uid))) throw forbidden('Join the circle first');
      if (circle.visibility === 'private') visibility = 'circle';
    }
    let location = input.location;
    let approxLocation = false;
    if (!location) {
      // Default to the organizer's area, never their own cell: use the center of the ~5 km area.
      const u = (await deps.table.get(keys.user(v.uid))) as UserItem | undefined;
      if (!u?.cell || !u.areaLabel) throw badRequest('Choose where this happens', { location: 'required' });
      location = { cell: snapToCell(cellCenter(u.cell.slice(0, PEOPLE_CELL_PRECISION)), CONTENT_CELL_PRECISION).cell, areaLabel: u.areaLabel.replace(/^Near /, '') };
      approxLocation = true;
    }
    await rateLimit(deps, 'activity', v.uid, newAccountFactor(v.createdAt, now));

    const result = await idempotent(deps, v.uid, c.req.header('idempotency-key'), async () => {
      const id = newId(now.getTime());
      const start = startsAt.toISOString();
      const sortKey = `${start}#${id}`;
      const tokens = searchTokens(input.title, input.venueName, input.category);
      const activity: ActivityItem = {
        ...keys.activity(id),
        type: 'activity',
        id,
        title: input.title,
        description: input.description,
        category: input.category,
        interests: input.interests,
        startsAt: start,
        endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : null,
        venueName: input.venueName,
        areaLabel: location.areaLabel,
        cell: location.cell,
        ...(approxLocation ? { approxLocation: true } : {}),
        maxParticipants: input.maxParticipants,
        participantCount: 1,
        commentCount: 0,
        status: 'scheduled',
        organizerId: v.uid,
        circleId: input.circleId ?? null,
        visibility,
        createdAt: now.toISOString(),
        tokens: visibility === 'public' ? tokens : [],
        ...(visibility === 'public' ? geoAttrs('ACT', location.cell, sortKey) : {}),
        ...(visibility === 'public' ? { gsi4pk: globalActsPk(start.slice(0, 7)), gsi4sk: sortKey } : {}),
        gsi3pk: listPk(v.uid, 'ORGANIZED'),
        gsi3sk: sortKey,
        ...(input.circleId ? { gsi5pk: circleListPk(input.circleId, 'ACTS'), gsi5sk: sortKey } : {}),
      };
      await deps.table.transact([
        { put: activity, condition: { notExists: 'pk' } },
        {
          put: {
            ...keys.participant(id, v.uid),
            type: 'participant',
            activityId: id,
            uid: v.uid,
            role: 'organizer',
            joinedAt: now.toISOString(),
            gsi3pk: listPk(v.uid, 'JOINED'),
            gsi3sk: sortKey,
          },
        },
        ...tokenPuts('ACT', id, activity.tokens),
      ]);
      const [view] = await activityViews(deps, v, [activity]);
      return { activity: view };
    });
    return c.json(result, 201);
  });

  /** Upcoming activities near the viewer (or a public place), soonest first. */
  r.get('/activities/nearby', async (c) => {
    const viewer = c.get('viewer');
    const size = pageSize(c);
    const radius = radiusKm(c, 10);
    const category = c.req.query('category');
    if (category && !(ACTIVITY_CATEGORY_IDS as string[]).includes(category)) throw badRequest('Unknown category');
    const interest = c.req.query('interest');
    if (interest && !INTEREST_IDS.includes(interest)) throw badRequest('Unknown interest');
    const blocks = await loadBlockSet(deps, viewer?.uid);
    const now = deps.now();
    const floor = new Date(now.getTime() - 2 * 3600_000).toISOString();
    const accept = (i: Record<string, unknown>) => {
      const a = i as ActivityItem;
      if (a.status !== 'scheduled' || blocks.has(a.organizerId)) return false;
      if (category && a.category !== category) return false;
      if (interest && !a.interests.includes(interest)) return false;
      const ends = a.endsAt ? Date.parse(a.endsAt) : Date.parse(a.startsAt) + 3 * 3600_000;
      return ends > now.getTime();
    };

    let items: ActivityItem[];
    let next: string | null;
    if (radius === 'global') {
      const cursor = deps.cursors.decode<{ m: string; after: string }>('acts-global', c.req.query('cursor'));
      ({ items, next } = await globalActivities(deps, now, size, accept, cursor));
    } else {
      const origin = queryOrigin(viewer, c.req.query('place'));
      const after = deps.cursors.decode<string>('acts-nearby', c.req.query('cursor'));
      const res = await geoQuery(deps, {
        type: 'ACT',
        originCell: origin,
        radiusKm: radius,
        forward: true,
        floor,
        pageSize: size,
        accept,
        ...(after ? { after } : {}),
      });
      items = res.items as ActivityItem[];
      next = res.next ? deps.cursors.encode('acts-nearby', res.next) : null;
    }
    const users = await loadUsers(deps, items.map((a) => a.organizerId));
    items = items.filter((a) => users.get(a.organizerId)?.status === 'active');
    return c.json({ items: await activityViews(deps, viewer, items), cursor: next });
  });

  async function globalActivities(
    deps: Deps,
    now: Date,
    size: number,
    accept: (i: Record<string, unknown>) => boolean,
    cursor: { m: string; after: string } | undefined,
  ): Promise<{ items: ActivityItem[]; next: string | null }> {
    const floor = new Date(now.getTime() - 2 * 3600_000).toISOString();
    const out: ActivityItem[] = [];
    let month = cursor?.m ?? floor.slice(0, 7);
    let after = cursor?.after ?? floor;
    const lastMonth = new Date(now.getTime() + 180 * DAY).toISOString().slice(0, 7);
    while (month <= lastMonth) {
      const page = await deps.table.query({ index: 'gsi4', pk: globalActsPk(month), sk: { gt: after }, limit: size * 2 });
      for (const it of page.items) {
        after = String(it.gsi4sk);
        if (accept(it)) out.push(it as ActivityItem);
        if (out.length === size) return { items: out, next: deps.cursors.encode('acts-global', { m: month, after }) };
      }
      if (page.lastKey) continue;
      month = nextMonth(month);
      after = '';
    }
    return { items: out, next: null };
  }

  r.get('/activities/:id', async (c) => {
    const viewer = c.get('viewer');
    const a = await viewableActivity(deps, viewer, c.req.param('id'));
    const [view] = await activityViews(deps, viewer, [a]);
    return c.json({ activity: view });
  });

  r.get('/activities/:id/participants', async (c) => {
    const viewer = viewerOf(c);
    const a = await viewableActivity(deps, viewer, c.req.param('id'));
    // Who is going is shared with the people going (and the organizer), not with every viewer.
    if (a.organizerId !== viewer.uid && viewer.role !== 'admin' && !(await deps.table.get(keys.participant(a.id, viewer.uid)))) {
      throw forbidden('Join the activity to see who’s going');
    }
    const page = await deps.table.query({ pk: `ACT#${a.id}`, sk: { beginsWith: 'MEMBER#' }, limit: 500 });
    const blocks = await loadBlockSet(deps, viewer.uid);
    const users = await loadUsers(deps, page.items.map((p) => String(p.uid)));
    const items = page.items
      .filter((p) => !blocks.has(String(p.uid)))
      .map((p) => ({ ...userSummary(deps, users.get(String(p.uid))), role: p.role }))
      .filter((u) => u.id !== 'deleted');
    return c.json({ items });
  });

  r.post('/activities/:id/join', async (c) => {
    const v = viewerOf(c, { write: true });
    const a = await viewableActivity(deps, v, c.req.param('id'));
    if (a.status !== 'scheduled') throw conflict('This activity is no longer open');
    await rateLimit(deps, 'join', v.uid);
    const now = deps.now().toISOString();
    try {
      await deps.table.transact([
        {
          put: {
            ...keys.participant(a.id, v.uid),
            type: 'participant',
            activityId: a.id,
            uid: v.uid,
            role: 'participant',
            joinedAt: now,
            gsi3pk: listPk(v.uid, 'JOINED'),
            gsi3sk: `${a.startsAt}#${a.id}`,
          },
          condition: { notExists: 'pk' },
        },
        {
          update: keys.activity(a.id),
          spec: { add: { participantCount: 1 } },
          condition: {
            and: [
              { attr: 'status', op: '=', value: 'scheduled' },
              { attr: 'participantCount', op: '<', attrRef: 'maxParticipants' },
              { attr: 'startsAt', op: '>', value: now },
            ],
          },
        },
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
      const already = await deps.table.get(keys.participant(a.id, v.uid));
      if (already) return c.json({ joined: true });
      throw conflict('This activity is full or has already started', 'activity_full');
    }
    await notify(deps, a.organizerId, {
      kind: 'activity_join',
      actorId: v.uid,
      text: `joined “${a.title}”`,
      link: `/a/${a.id}`,
    });
    return c.json({ joined: true });
  });

  r.delete('/activities/:id/join', async (c) => {
    const v = viewerOf(c, { write: true });
    const id = c.req.param('id');
    const a = (await deps.table.get(keys.activity(id))) as ActivityItem | undefined;
    if (!a) throw notFound('Activity not found');
    if (a.organizerId === v.uid) throw badRequest('Organizers cancel the activity instead of leaving');
    try {
      await deps.table.transact([
        { delete: keys.participant(id, v.uid), condition: { exists: 'pk' } },
        { update: keys.activity(id), spec: { add: { participantCount: -1 } } },
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
    }
    return c.json({ joined: false });
  });

  r.post('/activities/:id/cancel', async (c) => {
    const v = viewerOf(c, { write: true });
    const a = (await deps.table.get(keys.activity(c.req.param('id')))) as ActivityItem | undefined;
    if (!a) throw notFound('Activity not found');
    if (a.organizerId !== v.uid && v.role !== 'admin') throw forbidden('Only the organizer can cancel');
    if (a.status !== 'scheduled') throw conflict('This activity can no longer be cancelled', 'not_cancellable');
    await writeAll(deps, [
      {
        update: keys.activity(a.id),
        spec: { set: { status: 'cancelled' }, remove: [...GEO_ATTRS, 'gsi4pk', 'gsi4sk'] },
      },
      ...tokenDeletes('ACT', a.id, a.tokens),
    ]);
    const participants = await deps.table.query({ pk: `ACT#${a.id}`, sk: { beginsWith: 'MEMBER#' }, limit: 500 });
    for (const p of participants.items) {
      await notify(deps, String(p.uid), {
        kind: 'activity_update',
        actorId: v.uid,
        text: `cancelled “${a.title}”`,
        link: `/a/${a.id}`,
      });
    }
    return c.json({ cancelled: true });
  });

  /** The viewer's joined activities (organized ones included). */
  r.get('/me/activities', async (c) => {
    const v = viewerOf(c);
    const when = c.req.query('when') === 'past' ? 'past' : 'upcoming';
    const floor = new Date(deps.now().getTime() - 3 * 3600_000).toISOString();
    const page = await deps.table.query({
      index: 'gsi3',
      pk: listPk(v.uid, 'JOINED'),
      sk: when === 'upcoming' ? { gte: floor } : { lt: floor },
      forward: when === 'upcoming',
      limit: 50,
    });
    const acts = (await deps.table.batchGet(page.items.map((p) => keys.activity(String(p.activityId))))) as ActivityItem[];
    const order = new Map(page.items.map((p, i) => [String(p.activityId), i]));
    acts.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
    // Hidden (reported, awaiting review) activities stay visible to their organizer only, as on the detail page.
    const visible = acts.filter((a) => a.status !== 'removed' && (a.status !== 'hidden' || a.organizerId === v.uid));
    return c.json({ items: await activityViews(deps, v, visible) });
  });

  return r;
}

function nextMonth(m: string): string {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}
