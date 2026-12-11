import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv, Deps, Identity, Viewer } from '../context';
import type { UserItem } from '../domain/model';
import { bearerToken } from '../lib/auth';
import { ApiError, unauthorized } from '../lib/errors';
import { assertWritable } from '../lib/guards';
import { keys } from '../store/keys';

const CACHE_TTL_MS = 10 * 60 * 1000;

export function toViewer(u: UserItem): Viewer {
  return {
    uid: u.id,
    username: u.username,
    role: u.role,
    status: u.status,
    onboarded: u.onboarded,
    cell: u.cell,
    interests: u.interests,
    settings: u.settings,
    createdAt: u.createdAt,
  };
}

/**
 * Resolves the bearer token to an identity, then to a NearCircle account.
 * The identity→account mapping is immutable except on deletion, so it is cached per instance.
 */
export function authMiddleware(deps: Deps): MiddlewareHandler<AppEnv> {
  const cache = new Map<string, { uid: string; at: number }>();

  async function resolve(identity: Identity): Promise<UserItem | null> {
    const cacheKey = `${identity.provider}#${identity.subject}`;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      const u = (await deps.table.get(keys.user(hit.uid))) as UserItem | undefined;
      if (u && u.status !== 'deleted') return u;
      cache.delete(cacheKey);
    }
    const mapping = await deps.table.get(keys.identity(identity.provider, identity.subject));
    if (!mapping) return null;
    const uid = String(mapping.uid);
    const u = (await deps.table.get(keys.user(uid))) as UserItem | undefined;
    if (!u || u.status === 'deleted') return null;
    if (cache.size > 5000) cache.clear();
    cache.set(cacheKey, { uid, at: Date.now() });
    return u;
  }

  return async (c, next) => {
    c.set('identity', null);
    c.set('viewer', null);
    const header = c.req.header('authorization');
    if (header) {
      const token = bearerToken(header);
      if (!token) throw unauthorized('Malformed authorization header');
      const identity = await deps.verifyToken(token);
      c.set('identity', identity);
      const user = await resolve(identity);
      if (user) c.set('viewer', toViewer(user));
    }
    await next();
  };
}

export function viewerOf(
  c: Context<AppEnv>,
  opts: { onboarded?: boolean; write?: boolean } = {},
): Viewer {
  const v = c.get('viewer');
  if (!v) throw unauthorized();
  if (opts.write) assertWritable(v.status);
  if (opts.onboarded !== false && !v.onboarded) {
    throw new ApiError(403, 'onboarding_required', 'Finish setting up your profile first');
  }
  return v;
}

export function requireAdmin(c: Context<AppEnv>): Viewer {
  const v = viewerOf(c, { write: true }); // suspended admins lose moderation powers too
  if (v.role !== 'admin') throw new ApiError(403, 'forbidden', 'Administrators only');
  return v;
}

export function clientIp(c: Context<AppEnv>): string {
  return c.get('ip') || 'unknown';
}
