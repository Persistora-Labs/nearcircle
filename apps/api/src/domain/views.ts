import {
  type ActivityView,
  type CircleView,
  type CommentView,
  type Me,
  type PostView,
  type UserSummary,
  REACTION_IDS,
  cellCenter,
  distanceBucket,
  haversineKm,
} from '@nearcircle/shared';
import type { Deps, Viewer } from '../context';
import { keys, listPk } from '../store/keys';
import type { Item, Key } from '../store/table';
import type { ActivityItem, CircleItem, CommentItem, MemberItem, PostItem, UserItem } from './model';

/**
 * Posts and circles sit at a person-derived ~5 km area, so their labels never read closer than
 * "Within 5 mi" / "Within 10 km". Activities are at public venues and use the true bucket.
 */
export const AREA_FLOOR_KM = 8;

export const DELETED_USER: UserSummary = {
  id: 'deleted',
  username: 'deleted',
  displayName: 'Deleted account',
  avatarUrl: null,
};

export const mediaUrl = (deps: Deps, key: string | null | undefined) =>
  key ? `${deps.config.mediaBaseUrl}/${key}` : null;

export function userSummary(deps: Deps, u: UserItem | undefined): UserSummary {
  if (!u || u.status === 'deleted') return DELETED_USER;
  return { id: u.id, username: u.username, displayName: u.displayName, avatarUrl: mediaUrl(deps, u.avatarKey) };
}

export function meView(deps: Deps, u: UserItem): Me {
  return {
    ...userSummary(deps, u),
    bio: u.bio,
    interests: u.interests,
    areaLabel: u.areaLabel,
    hasLocation: Boolean(u.cell),
    onboarded: u.onboarded,
    role: u.role,
    settings: u.settings,
    followerCount: u.followerCount,
    followingCount: u.followingCount,
    createdAt: u.createdAt,
  };
}

export async function loadUsers(deps: Deps, ids: Iterable<string>): Promise<Map<string, UserItem>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const items = (await deps.table.batchGet(unique.map((id) => keys.user(id)))) as UserItem[];
  return new Map(items.map((u) => [u.id, u]));
}

/** Everyone the viewer blocked or was blocked by. Both directions hide content. */
export async function loadBlockSet(deps: Deps, uid: string | undefined): Promise<Set<string>> {
  if (!uid) return new Set();
  const [mine, theirs] = await Promise.all([
    deps.table.query({ pk: `USER#${uid}`, sk: { beginsWith: 'BLOCK#' }, limit: 1000 }),
    deps.table.query({ index: 'gsi3', pk: listPk(uid, 'BLOCKEDBY'), limit: 1000 }),
  ]);
  return new Set([
    ...mine.items.map((i) => String(i.sk).slice('BLOCK#'.length)),
    ...theirs.items.map((i) => String(i.blocker)),
  ]);
}

export async function existing(deps: Deps, ks: Key[]): Promise<Set<string>> {
  if (ks.length === 0) return new Set();
  const items = await deps.table.batchGet(ks);
  return new Set(items.map((i) => `${i.pk}|${i.sk}`));
}

export const has = (set: Set<string>, k: Key) => set.has(`${k.pk}|${k.sk}`);

/**
 * Distance label between the viewer's private origin and a content cell.
 * `floorKm` keeps person-derived locations (posts, circles) from ever reading as "very close".
 */
export function distanceLabel(viewer: Viewer | null, cell: string | null, floorKm = 0): string | null {
  if (!viewer?.cell || !cell) return null;
  const km = haversineKm(cellCenter(viewer.cell), cellCenter(cell));
  return distanceBucket(Math.max(km, floorKm), viewer.settings.distanceUnit);
}

export function kmBetween(a: string, b: string): number {
  return haversineKm(cellCenter(a), cellCenter(b));
}

export async function loadCircles(deps: Deps, ids: Iterable<string | null>): Promise<Map<string, CircleItem>> {
  const unique = [...new Set([...ids].filter((x): x is string => Boolean(x)))];
  if (!unique.length) return new Map();
  const items = (await deps.table.batchGet(unique.map((id) => keys.circle(id)))) as CircleItem[];
  return new Map(items.map((c) => [c.id, c]));
}

const circleRef = (c: CircleItem | undefined) => (c ? { id: c.id, name: c.name, slug: c.slug } : null);

export async function activityViews(deps: Deps, viewer: Viewer | null, items: ActivityItem[]): Promise<ActivityView[]> {
  const [users, circles, joined] = await Promise.all([
    loadUsers(deps, items.map((a) => a.organizerId)),
    loadCircles(deps, items.map((a) => a.circleId)),
    viewer ? existing(deps, items.map((a) => keys.participant(a.id, viewer.uid))) : Promise.resolve(new Set<string>()),
  ]);
  return items.map((a) => ({
    id: a.id,
    title: a.title,
    description: a.description,
    category: a.category,
    interests: a.interests,
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    venueName: a.venueName,
    areaLabel: a.areaLabel,
    distance: distanceLabel(viewer, a.cell, a.approxLocation ? AREA_FLOOR_KM : 0),
    maxParticipants: a.maxParticipants,
    participantCount: a.participantCount,
    commentCount: a.commentCount,
    status: a.status === 'hidden' ? 'removed' : a.status,
    organizer: userSummary(deps, users.get(a.organizerId)),
    circle: circleRef(circles.get(a.circleId ?? '')),
    joined: viewer ? has(joined, keys.participant(a.id, viewer.uid)) : false,
    isOrganizer: viewer?.uid === a.organizerId,
    createdAt: a.createdAt,
    shareUrl: `${deps.config.publicBaseUrl}/a/${a.id}`,
  }));
}

export async function postViews(deps: Deps, viewer: Viewer | null, items: PostItem[]): Promise<PostView[]> {
  const [users, circles, reactions, saves] = await Promise.all([
    loadUsers(deps, items.map((p) => p.authorId)),
    loadCircles(deps, items.map((p) => p.circleId)),
    viewer ? deps.table.batchGet(items.map((p) => keys.reaction(p.id, viewer.uid))) : Promise.resolve([] as Item[]),
    viewer ? existing(deps, items.map((p) => keys.save(viewer.uid, p.id))) : Promise.resolve(new Set<string>()),
  ]);
  const myReactions = new Map(reactions.map((r) => [String(r.pk).slice('POST#'.length), r.reaction as string]));
  return items.map((p) => {
    const removed = p.status !== 'published';
    return {
      id: p.id,
      body: removed ? '' : p.body,
      hashtags: removed ? [] : p.hashtags,
      interests: p.interests,
      imageUrls: removed ? [] : p.imageKeys.map((k) => mediaUrl(deps, k)!),
      author: userSummary(deps, users.get(p.authorId)),
      areaLabel: p.areaLabel,
      distance: distanceLabel(viewer, p.cell, AREA_FLOOR_KM),
      circle: circleRef(circles.get(p.circleId ?? '')),
      reactionCounts: reactionCounts(p),
      myReaction: (myReactions.get(p.id) as PostView['myReaction']) ?? null,
      commentCount: p.commentCount,
      saved: viewer ? has(saves, keys.save(viewer.uid, p.id)) : false,
      createdAt: p.createdAt,
      status: p.status,
      shareUrl: `${deps.config.publicBaseUrl}/p/${p.id}`,
    };
  });
}

export function reactionCounts(p: PostItem): PostView['reactionCounts'] {
  const out: PostView['reactionCounts'] = {};
  for (const id of REACTION_IDS) {
    const n = p[`rc_${id}`];
    if (typeof n === 'number' && n > 0) out[id] = n;
  }
  return out;
}

export async function commentViews(deps: Deps, items: CommentItem[]): Promise<CommentView[]> {
  const users = await loadUsers(deps, items.map((c) => c.authorId));
  return items.map((c) => ({
    id: c.id,
    body: c.status === 'published' ? c.body : '',
    author: userSummary(deps, users.get(c.authorId)),
    parentId: c.replyTo,
    createdAt: c.createdAt,
    removed: c.status !== 'published',
  }));
}

export async function circleViews(deps: Deps, viewer: Viewer | null, items: CircleItem[]): Promise<CircleView[]> {
  const memberships = viewer
    ? ((await deps.table.batchGet(items.map((c) => keys.circleMember(c.id, viewer.uid)))) as MemberItem[])
    : [];
  const byCircle = new Map(memberships.map((m) => [m.circleId, m]));
  return items.map((c) => {
    const m = byCircle.get(c.id);
    return {
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      visibility: c.visibility,
      interests: c.interests,
      rules: c.rules,
      areaLabel: c.areaLabel,
      distance: distanceLabel(viewer, c.cell, AREA_FLOOR_KM),
      memberCount: c.memberCount,
      membership: !m ? 'none' : m.status === 'pending' ? 'pending' : m.role,
      createdAt: c.createdAt,
      shareUrl: `${deps.config.publicBaseUrl}/c/${c.slug}`,
    };
  });
}

/**
 * The owner filter every content list applies: drops items whose owner the viewer blocked or was
 * blocked by, and items whose owner is not active (suspended, deleted, or mid-deletion). Order
 * is preserved. Pass `blocks` when the caller already loaded them for its own query filter.
 * Single items use the same rules through `assertAudience` in access.ts.
 */
export async function withVisibleOwners<T>(
  deps: Deps,
  viewerUid: string | undefined,
  items: T[],
  ownerOf: (t: T) => string,
  blocks?: Set<string>,
): Promise<T[]> {
  if (items.length === 0) return items;
  const [blocked, owners] = await Promise.all([
    blocks ?? loadBlockSet(deps, viewerUid),
    loadUsers(deps, items.map(ownerOf)),
  ]);
  return items.filter((t) => {
    const owner = ownerOf(t);
    return !blocked.has(owner) && owners.get(owner)?.status === 'active';
  });
}
