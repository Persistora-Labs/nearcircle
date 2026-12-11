import { CONTENT_CELL_PRECISION, placeById, snapToCell } from '@nearcircle/shared';
import type { Deps, Viewer } from '../context';
import { badRequest, notFound } from '../lib/errors';
import { keys } from '../store/keys';
import type { ActivityItem, CircleItem, MemberItem, PostItem, UserItem } from './model';
import { loadBlockSet } from './views';

export async function activeMembership(deps: Deps, circleId: string, uid: string | undefined): Promise<MemberItem | null> {
  if (!uid) return null;
  const m = (await deps.table.get(keys.circleMember(circleId, uid))) as MemberItem | undefined;
  return m && m.status === 'active' ? m : null;
}

export const isModerator = (m: MemberItem | null) => m?.role === 'owner' || m?.role === 'moderator';

/**
 * Loads content the viewer may see, or throws 404 (never 403, so existence is not leaked).
 * Rules: published/scheduled only (authors and admins excepted), no blocked owners, circle-only
 * content requires active membership.
 */
export async function viewableActivity(deps: Deps, viewer: Viewer | null, id: string): Promise<ActivityItem> {
  const a = (await deps.table.get(keys.activity(id))) as ActivityItem | undefined;
  if (!a) throw notFound('Activity not found');
  const own = viewer?.uid === a.organizerId;
  if ((a.status === 'removed' || a.status === 'hidden') && !own && viewer?.role !== 'admin') {
    throw notFound('Activity not found');
  }
  await assertAudience(deps, viewer, a.organizerId, a.visibility, a.circleId);
  return a;
}

export async function viewablePost(deps: Deps, viewer: Viewer | null, id: string): Promise<PostItem> {
  const p = (await deps.table.get(keys.post(id))) as PostItem | undefined;
  if (!p) throw notFound('Post not found');
  const own = viewer?.uid === p.authorId;
  if (p.status !== 'published' && !own && viewer?.role !== 'admin') throw notFound('Post not found');
  await assertAudience(deps, viewer, p.authorId, p.visibility, p.circleId);
  return p;
}

async function assertAudience(
  deps: Deps,
  viewer: Viewer | null,
  ownerId: string,
  visibility: 'public' | 'circle',
  circleId: string | null,
) {
  if (viewer?.role === 'admin') return;
  const [blocks, owner] = await Promise.all([
    loadBlockSet(deps, viewer?.uid),
    deps.table.get(keys.user(ownerId)) as Promise<UserItem | undefined>,
  ]);
  // Same owner rule as withVisibleOwners (views.ts): blocked, suspended, deleted or being deleted.
  if (blocks.has(ownerId)) throw notFound();
  if (!owner || owner.status !== 'active') throw notFound();
  if (visibility === 'circle') {
    if (!circleId || !(await activeMembership(deps, circleId, viewer?.uid))) throw notFound();
  }
}

export async function loadCircle(deps: Deps, id: string): Promise<CircleItem> {
  const c = (await deps.table.get(keys.circle(id))) as CircleItem | undefined;
  // Hidden (reported, awaiting review) circles are unavailable everywhere, like removed ones.
  if (!c || c.status === 'removed' || c.status === 'hidden') throw notFound('Circle not found');
  return c;
}

/**
 * Where a discovery query is centered: an explicit public place (city pages, exploring another
 * city), otherwise the viewer's private cell. Arbitrary coordinates are never accepted here.
 */
export function queryOrigin(viewer: Viewer | null, placeId: string | undefined): string {
  if (placeId) {
    const place = placeById.get(placeId);
    if (!place) throw badRequest('Unknown place');
    return snapToCell(place, CONTENT_CELL_PRECISION).cell;
  }
  if (viewer?.cell) return viewer.cell;
  throw badRequest('Set your area to see what is nearby', { location: 'required' });
}
