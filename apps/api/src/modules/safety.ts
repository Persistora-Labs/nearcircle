import { reportInputSchema, resolveReportSchema } from '@nearcircle/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { type AppEnv, type Deps, parse } from '../context';
import { queryAll } from '../domain/accounts';
import { GEO_ATTRS, deleteKeys, notify, peopleIndexUpdate } from '../domain/indexing';
import type { ActivityItem, CircleItem, CommentItem, PostItem, ReportItem, UserItem } from '../domain/model';
import { loadUsers, userSummary } from '../domain/views';
import { badRequest, conflict, notFound } from '../lib/errors';
import { audit, rateLimit } from '../lib/guards';
import { newId } from '../lib/ids';
import { clientIp, requireAdmin, viewerOf } from '../http/middleware';
import { OPEN_REPORTS_PK, keys } from '../store/keys';
import type { Key } from '../store/table';
import { isConditionFailed } from '../store/table';
import { removePost } from './posts';

/** Distinct reporters needed before content is hidden pending review. */
export const AUTO_HIDE_THRESHOLD = 3;

type TargetType = ReportItem['targetType'];

interface ResolvedTarget {
  key: Key;
  ownerId: string | null;
  item: Record<string, unknown>;
}

/** Comment ids are "<post|activity>:<parentId>:<commentId>". */
async function resolveTarget(deps: Deps, type: TargetType, id: string): Promise<ResolvedTarget> {
  let key: Key;
  if (type === 'comment') {
    const [kind, parentId, commentId] = id.split(':');
    if (!kind || !parentId || !commentId || !['post', 'activity'].includes(kind)) throw badRequest('Invalid comment reference');
    key = keys.comment(`${kind === 'post' ? 'POST' : 'ACT'}#${parentId}`, commentId);
  } else {
    key = {
      user: keys.user(id),
      post: keys.post(id),
      activity: keys.activity(id),
      circle: keys.circle(id),
    }[type];
  }
  const item = await deps.table.get(key);
  if (!item) throw notFound('Content not found');
  const ownerId =
    type === 'user'
      ? id
      : type === 'post'
        ? (item as PostItem).authorId
        : type === 'comment'
          ? (item as CommentItem).authorId
          : type === 'activity'
            ? (item as ActivityItem).organizerId
            : (item as CircleItem).ownerId;
  return { key, ownerId, item };
}

async function setContentStatus(deps: Deps, type: TargetType, t: ResolvedTarget, status: 'hidden' | 'removed' | 'restore') {
  if (type === 'user') return;
  if (status === 'restore') {
    // Only auto-hidden content keeps its indexes and media; removed content cannot be brought back.
    if (t.item.status === 'removed') throw conflict('Removed content cannot be restored', 'not_restorable');
    if (t.item.status !== 'hidden') return;
    const restored = type === 'activity' ? 'scheduled' : type === 'circle' ? 'active' : 'published';
    // Index attributes were kept while hidden, so restoring is just the status flip.
    await deps.table.update(t.key, { set: { status: restored } });
    return;
  }
  if (status === 'removed' && type === 'post') {
    await removePost(deps, t.item as PostItem);
    return;
  }
  await deps.table.update(t.key, {
    set: { status, ...(type === 'comment' && status === 'removed' ? { body: '' } : {}) },
    ...(status === 'removed' ? { remove: [...GEO_ATTRS, 'gsi4pk', 'gsi4sk', 'gsi5pk', 'gsi5sk'] } : {}),
  });
}

export function safetyRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.post('/reports', async (c) => {
    const v = viewerOf(c, { onboarded: false });
    const input = parse(reportInputSchema, await c.req.json());
    await rateLimit(deps, 'report', v.uid);
    const target = await resolveTarget(deps, input.targetType, input.targetId);
    if (target.ownerId === v.uid) throw badRequest('You cannot report your own content');
    const now = deps.now().toISOString();
    const id = newId();
    try {
      await deps.table.transact([
        {
          put: { ...keys.reportBy(input.targetType, input.targetId, v.uid), type: 'report_ref', reportId: id, createdAt: now },
          condition: { notExists: 'pk' },
        },
        {
          put: {
            ...keys.report(id),
            type: 'report',
            id,
            reporterId: v.uid,
            targetType: input.targetType,
            targetId: input.targetId,
            targetOwnerId: target.ownerId,
            reason: input.reason,
            details: input.details ?? '',
            status: 'open',
            createdAt: now,
            gsi4pk: OPEN_REPORTS_PK,
            gsi4sk: id,
          },
        },
      ]);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
      return c.json({ received: true, duplicate: true });
    }

    // Community safety valve: several independent reports hide content until a moderator looks.
    const reporters = await deps.table.query({ pk: `REPORTED#${input.targetType}#${input.targetId}`, limit: AUTO_HIDE_THRESHOLD + 1 });
    const status = String(target.item.status ?? '');
    if (reporters.items.length >= AUTO_HIDE_THRESHOLD && input.targetType !== 'user' && ['published', 'scheduled', 'active'].includes(status)) {
      await setContentStatus(deps, input.targetType, target, 'hidden');
      await audit(deps, { actor: null, action: 'content.auto_hide', targetType: input.targetType, targetId: input.targetId });
    }
    return c.json({ received: true }, 201);
  });

  // ---- Administration (moderation queue, emergency removal) --------------------------------

  r.get('/admin/reports', async (c) => {
    requireAdmin(c);
    const after = deps.cursors.decode<string>('reports', c.req.query('cursor'));
    const page = await deps.table.query({ index: 'gsi4', pk: OPEN_REPORTS_PK, limit: 50, ...(after ? { sk: { gt: after } } : {}) });
    const reports = page.items as ReportItem[];
    const users = await loadUsers(deps, reports.flatMap((rep) => [rep.reporterId, ...(rep.targetOwnerId ? [rep.targetOwnerId] : [])]));
    const items = await Promise.all(
      reports.map(async (rep) => {
        let preview: string | null = null;
        let targetStatus: string | null = null;
        try {
          const t = await resolveTarget(deps, rep.targetType, rep.targetId);
          targetStatus = String(t.item.status ?? '');
          preview = String(t.item.body ?? t.item.title ?? t.item.name ?? t.item.displayName ?? '').slice(0, 280);
        } catch {
          preview = null;
        }
        return {
          id: rep.id,
          reason: rep.reason,
          details: rep.details,
          targetType: rep.targetType,
          targetId: rep.targetId,
          targetStatus,
          preview,
          reporter: userSummary(deps, users.get(rep.reporterId)),
          targetOwner: rep.targetOwnerId ? userSummary(deps, users.get(rep.targetOwnerId)) : null,
          createdAt: rep.createdAt,
        };
      }),
    );
    const last = reports[reports.length - 1];
    return c.json({ items, cursor: page.lastKey && last ? deps.cursors.encode('reports', last.id) : null });
  });

  r.post('/admin/reports/:id/resolve', async (c) => {
    const admin = requireAdmin(c);
    const input = parse(resolveReportSchema, await c.req.json());
    const rep = (await deps.table.get(keys.report(c.req.param('id')))) as ReportItem | undefined;
    if (!rep) throw notFound('Report not found');
    if (rep.status === 'resolved') return c.json({ resolved: true });
    const target = await resolveTarget(deps, rep.targetType, rep.targetId).catch(() => null);
    if (target) {
      if (input.action === 'remove_content') await setContentStatus(deps, rep.targetType, target, 'removed');
      if (input.action === 'restore_content') await setContentStatus(deps, rep.targetType, target, 'restore');
      if (input.action === 'suspend_user' && target.ownerId) await setUserStatus(deps, target.ownerId, 'suspended');
    }
    // A decision resets the auto-hide count and lets members report the target again later.
    const refs = await queryAll(deps, { pk: `REPORTED#${rep.targetType}#${rep.targetId}` }, 1000);
    await deleteKeys(deps, refs.map((r) => ({ pk: String(r.pk), sk: String(r.sk) })));
    await deps.table.update(keys.report(rep.id), {
      set: { status: 'resolved', resolution: input.action, resolvedBy: admin.uid, resolvedAt: deps.now().toISOString(), note: input.note ?? '' },
      remove: ['gsi4pk', 'gsi4sk'],
    });
    if (target?.ownerId && (input.action === 'remove_content' || input.action === 'suspend_user')) {
      await notify(deps, target.ownerId, {
        kind: 'moderation',
        actorId: null,
        text: input.action === 'suspend_user' ? 'Your account was suspended for violating the community guidelines.' : 'Some of your content was removed for violating the community guidelines.',
        link: '/guidelines',
      });
    }
    await audit(deps, { actor: admin.uid, action: `report.${input.action}`, targetType: rep.targetType, targetId: rep.targetId, ip: clientIp(c), meta: { reportId: rep.id } });
    return c.json({ resolved: true });
  });

  /** Emergency takedown, independent of reports. */
  r.post('/admin/takedown', async (c) => {
    const admin = requireAdmin(c);
    const input = parse(
      z.object({ targetType: z.enum(['post', 'comment', 'activity', 'circle', 'user']), targetId: z.string().min(1).max(80), reason: z.string().min(3).max(500) }),
      await c.req.json(),
    );
    const target = await resolveTarget(deps, input.targetType, input.targetId);
    if (input.targetType === 'user') await setUserStatus(deps, input.targetId, 'suspended');
    else await setContentStatus(deps, input.targetType, target, 'removed');
    await audit(deps, { actor: admin.uid, action: 'admin.takedown', targetType: input.targetType, targetId: input.targetId, ip: clientIp(c), meta: { reason: input.reason } });
    return c.json({ removed: true });
  });

  r.post('/admin/users/:id/status', async (c) => {
    const admin = requireAdmin(c);
    const { status } = parse(z.object({ status: z.enum(['active', 'suspended']) }), await c.req.json());
    if (c.req.param('id') === admin.uid) throw badRequest('You cannot change your own status');
    await setUserStatus(deps, c.req.param('id'), status);
    await audit(deps, { actor: admin.uid, action: `user.${status}`, targetType: 'user', targetId: c.req.param('id'), ip: clientIp(c) });
    return c.json({ status });
  });

  return r;
}

async function setUserStatus(deps: Deps, uid: string, status: 'active' | 'suspended') {
  const u = (await deps.table.get(keys.user(uid))) as UserItem | undefined;
  if (!u || u.status === 'deleted') throw notFound('User not found');
  const people = peopleIndexUpdate({ ...u, status });
  try {
    await deps.table.update(
      keys.user(uid),
      { set: { status, ...people.set }, ...(people.remove ? { remove: people.remove } : {}) },
      // Never reinstate an account that was deleted after the read above.
      { attr: 'status', op: '<>', value: 'deleted' },
    );
  } catch (e) {
    if (isConditionFailed(e)) throw notFound('User not found');
    throw e;
  }
}
