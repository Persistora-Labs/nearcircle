import {
  PEOPLE_CELL_PRECISION,
  type PersonSuggestion,
  coverCircle,
  cellCenter,
  distanceBucket,
  normalizeQuery,
} from '@nearcircle/shared';
import { Hono } from 'hono';
import { type AppEnv, type Deps } from '../context';
import type { ActivityItem, CircleItem, UserItem } from '../domain/model';
import { activityViews, circleViews, kmBetween, loadBlockSet, userSummary, withVisibleOwners } from '../domain/views';
import { ApiError, badRequest } from '../lib/errors';
import { rateLimit } from '../lib/guards';
import { viewerOf } from '../http/middleware';
import { radiusKm } from '../http/params';
import { geoPk, keys } from '../store/keys';

const PEOPLE_MAX_RADIUS_KM = 41; // 25 miles
const PEOPLE_MIN_DISTANCE_KM = 8; // labels start at "Within 5 mi"

export function discoverRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  /**
   * People with shared interests nearby. Safeguards (see docs/security/threat-model.md):
   *  - opt-in on both sides: only discoverable users appear, and only discoverable viewers can look;
   *  - ~5 km cells and coarse distance buckets, so repeated queries cannot triangulate anyone;
   *  - hard cap of 30 results, no pagination, rate limited per account.
   */
  r.get('/discover/people', async (c) => {
    const v = viewerOf(c);
    if (!v.settings.discoverable) {
      throw new ApiError(403, 'not_discoverable', 'Turn on “Let nearby people find me” to see people near you.');
    }
    if (!v.cell) throw badRequest('Set your area to find people nearby', { location: 'required' });
    await rateLimit(deps, 'people', v.uid);
    const radius = radiusKm(c, 10);
    const km = radius === 'global' ? PEOPLE_MAX_RADIUS_KM : Math.min(radius, PEOPLE_MAX_RADIUS_KM);
    const origin = v.cell.slice(0, PEOPLE_CELL_PRECISION);
    let partitions: string[];
    try {
      partitions = coverCircle(cellCenter(origin), km, 4, 32);
    } catch (e) {
      if (e instanceof RangeError) throw badRequest('People nearby is not available in this area yet');
      throw e;
    }
    const pages = await Promise.all(
      partitions.map((p) => deps.table.query({ index: 'gsi1', pk: geoPk.fine('PERSON', p), limit: 200 })),
    );
    const blocks = await loadBlockSet(deps, v.uid);
    const candidates = (await deps.table.batchGet(
      pages
        .flatMap((p) => p.items)
        .map((i) => String(i.gsi1sk).split('#')[1]!)
        .filter((uid) => uid !== v.uid && !blocks.has(uid))
        .map((uid) => keys.user(uid)),
    )) as UserItem[];
    const mine = new Set(v.interests);
    const scored = candidates
      .filter((u) => u.status === 'active' && u.settings.discoverable && u.cell)
      .map((u) => {
        const area = u.cell!.slice(0, PEOPLE_CELL_PRECISION);
        const d = kmBetween(origin, area);
        const shared = u.interests.filter((i) => mine.has(i));
        return { u, d, shared };
      })
      .filter((x) => x.d <= km && x.shared.length > 0)
      .sort((a, b) => b.shared.length - a.shared.length || a.d - b.d);
    const items: PersonSuggestion[] = scored.slice(0, 30).map(({ u, d, shared }) => ({
      ...userSummary(deps, u),
      bio: u.settings.profileVisibility === 'private' ? '' : u.bio,
      sharedInterests: shared,
      distance: distanceBucket(Math.max(d, PEOPLE_MIN_DISTANCE_KM), v.settings.distanceUnit),
    }));
    return c.json({ items });
  });

  /** Search over the low-cost token index. Signed-in only (scraping friction). */
  r.get('/search', async (c) => {
    const v = viewerOf(c);
    await rateLimit(deps, 'search', v.uid);
    const q = c.req.query('q') ?? '';
    const type = c.req.query('type') ?? 'activities';
    if (q.trim().startsWith('#')) return c.json({ redirect: `/tags/${encodeURIComponent(q.trim().slice(1))}`, items: [] });
    const token = normalizeQuery(q);
    if (token.length < 2) return c.json({ items: [] });
    const tokType = type === 'activities' ? 'ACT' : type === 'circles' ? 'CIRCLE' : type === 'people' ? 'USER' : null;
    if (!tokType) throw badRequest('Unknown search type');
    const page = await deps.table.query({ pk: `TOK#${tokType}#${token.slice(0, 2)}`, sk: { beginsWith: token }, limit: 100 });
    const ids = [...new Set(page.items.map((i) => String(i.ref)))];
    const blocks = await loadBlockSet(deps, v.uid);
    const byDistance = <T extends { cell: string | null }>(a: T, b: T) =>
      v.cell && a.cell && b.cell ? kmBetween(v.cell, a.cell) - kmBetween(v.cell, b.cell) : 0;

    if (tokType === 'ACT') {
      const now = deps.now().toISOString();
      const upcoming = ((await deps.table.batchGet(ids.map((id) => keys.activity(id)))) as ActivityItem[]).filter(
        (a) => a.status === 'scheduled' && a.visibility === 'public' && a.startsAt > now,
      );
      const acts = (await withVisibleOwners(deps, v.uid, upcoming, (a) => a.organizerId, blocks)).sort(byDistance).slice(0, 30);
      return c.json({ items: await activityViews(deps, v, acts) });
    }
    if (tokType === 'CIRCLE') {
      const open = ((await deps.table.batchGet(ids.map((id) => keys.circle(id)))) as CircleItem[]).filter(
        (ci) => ci.status === 'active',
      );
      const circles = (await withVisibleOwners(deps, v.uid, open, (ci) => ci.ownerId, blocks)).sort(byDistance).slice(0, 30);
      return c.json({ items: await circleViews(deps, v, circles) });
    }
    const users = ((await deps.table.batchGet(ids.map((id) => keys.user(id)))) as UserItem[])
      .filter((u) => u.status === 'active' && u.onboarded && u.settings.profileVisibility !== 'private' && !blocks.has(u.id))
      .slice(0, 30);
    return c.json({ items: users.map((u) => ({ ...userSummary(deps, u), bio: u.bio })) });
  });

  return r;
}
