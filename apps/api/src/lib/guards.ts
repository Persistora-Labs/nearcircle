import { createHash } from 'node:crypto';
import type { Deps } from '../context';
import { keys } from '../store/keys';
import { isConditionFailed } from '../store/table';
import { ApiError, badRequest, conflict, tooMany } from './errors';
import { newId } from './ids';

/**
 * Per-subject fixed-window limits backed by the table (atomic ADD + TTL).
 * API Gateway throttling caps total traffic; these stop one account or IP from abusing a feature.
 */
export const LIMITS = {
  devLogin: { limit: 20, windowSec: 3600 },
  post: { limit: 10, windowSec: 3600 },
  comment: { limit: 60, windowSec: 3600 },
  activity: { limit: 10, windowSec: 86400 },
  circle: { limit: 5, windowSec: 86400 },
  follow: { limit: 100, windowSec: 86400 },
  report: { limit: 20, windowSec: 86400 },
  location: { limit: 10, windowSec: 86400 },
  people: { limit: 30, windowSec: 3600 },
  search: { limit: 60, windowSec: 60 },
  upload: { limit: 30, windowSec: 3600 },
  export: { limit: 3, windowSec: 86400 },
  reaction: { limit: 300, windowSec: 3600 },
  join: { limit: 60, windowSec: 3600 },
} as const;

export type LimitName = keyof typeof LIMITS;

export async function rateLimit(deps: Deps, name: LimitName, subject: string, factor = 1): Promise<void> {
  const { limit, windowSec } = LIMITS[name];
  const nowSec = Math.floor(deps.now().getTime() / 1000);
  const window = Math.floor(nowSec / windowSec);
  const item = await deps.table.update(keys.rate(name, subject, String(window)), {
    add: { count: 1 },
    set: { ttl: (window + 1) * windowSec + 300 },
  });
  if ((item.count as number) > Math.max(1, Math.floor(limit * factor))) throw tooMany();
}

/** Accounts younger than a day get half the write allowance (spam and bot friction). */
export function newAccountFactor(createdAt: string, now: Date): number {
  return now.getTime() - Date.parse(createdAt) < 24 * 3600 * 1000 ? 0.5 : 1;
}

const IDEM_KEY = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Makes create endpoints safe to retry. The first request claims the key; retries get the
 * stored response; a concurrent duplicate gets 409 instead of creating a second record.
 */
export async function idempotent<T>(
  deps: Deps,
  uid: string,
  key: string | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (!key) return run();
  if (!IDEM_KEY.test(key)) throw badRequest('Invalid Idempotency-Key header');
  const k = keys.idempotency(uid, key);
  const nowSec = Math.floor(deps.now().getTime() / 1000);
  try {
    await deps.table.put(
      { ...k, state: 'pending', ttl: nowSec + 86400 },
      { or: [{ notExists: 'pk' }, { attr: 'ttl', op: '<', value: nowSec }] },
    );
  } catch (e) {
    if (!isConditionFailed(e)) throw e;
    const existing = await deps.table.get(k);
    if (existing?.state === 'done') return existing.response as T;
    throw conflict('This request is already being processed', 'request_in_progress');
  }
  try {
    const response = await run();
    await deps.table.put({ ...k, state: 'done', response: response as unknown, ttl: nowSec + 86400 });
    return response;
  } catch (e) {
    await deps.table.delete(k).catch(() => undefined);
    throw e;
  }
}

export function hashIp(ip: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${ip}`).digest('base64url').slice(0, 16);
}

export interface AuditEvent {
  actor: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  ip?: string;
  meta?: Record<string, unknown>;
}

/** Append-only audit trail, kept 400 days. Never include message bodies or locations here. */
export async function audit(deps: Deps, event: AuditEvent): Promise<void> {
  const now = deps.now();
  const day = now.toISOString().slice(0, 10).replaceAll('-', '');
  await deps.table.put({
    ...keys.audit(day, newId(now.getTime())),
    type: 'audit',
    at: now.toISOString(),
    actor: event.actor,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    ipHash: event.ip ? hashIp(event.ip, deps.config.ipHashSalt) : undefined,
    meta: event.meta,
    ttl: Math.floor(now.getTime() / 1000) + 400 * 86400,
  });
}

export function assertWritable(status: string): void {
  if (status === 'suspended') {
    throw new ApiError(403, 'account_suspended', 'Your account is suspended. Contact support if you think this is a mistake.');
  }
}
