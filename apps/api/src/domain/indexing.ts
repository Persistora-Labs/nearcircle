import { PEOPLE_CELL_PRECISION, searchTokens } from '@nearcircle/shared';
import type { Deps } from '../context';
import { newId } from '../lib/ids';
import { geoPk, keys } from '../store/keys';
import type { Key, TransactOp } from '../store/table';
import type { NotificationView } from '@nearcircle/shared';
import type { UserItem } from './model';

/** Geo index attributes for content. `cell` may be precision 5 or 6. */
export function geoAttrs(type: 'ACT' | 'POST' | 'CIRCLE', cell: string | null, sk: string) {
  if (!cell) return {};
  return {
    gsi1pk: geoPk.fine(type, cell),
    gsi1sk: sk,
    gsi2pk: geoPk.coarse(type, cell),
    gsi2sk: sk,
  };
}

export const GEO_ATTRS = ['gsi1pk', 'gsi1sk', 'gsi2pk', 'gsi2sk'];

/** People-discovery index entry: only for discoverable, onboarded, active users with a location. */
export function peopleIndexUpdate(
  u: Pick<UserItem, 'id' | 'cell' | 'settings' | 'onboarded' | 'status'>,
): { set?: Record<string, string>; remove?: string[] } {
  if (u.cell && u.settings.discoverable && u.onboarded && u.status === 'active') {
    const area = u.cell.slice(0, PEOPLE_CELL_PRECISION);
    return { set: { gsi1pk: geoPk.fine('PERSON', area), gsi1sk: `${area}#${u.id}` } };
  }
  return { remove: ['gsi1pk', 'gsi1sk'] };
}

export type TokenType = 'ACT' | 'CIRCLE' | 'USER';

export function tokenPuts(type: TokenType, id: string, tokens: string[]): TransactOp[] {
  return tokens.map((t) => ({ put: { ...keys.token(type, t, id), type: 'token', ref: id, token: t } }));
}

export function tokenDeletes(type: TokenType, id: string, tokens: string[] | undefined): TransactOp[] {
  return (tokens ?? []).map((t) => ({ delete: keys.token(type, t, id) }));
}

/**
 * Index changes from `before` to `after`: only tokens that actually changed are written, so a
 * token never appears as both a delete and a put in one transaction (DynamoDB rejects that).
 */
export function tokenDiff(type: TokenType, id: string, before: string[] | undefined, after: string[]): TransactOp[] {
  const old = new Set(before ?? []);
  const next = new Set(after);
  return [
    ...tokenDeletes(type, id, [...old].filter((t) => !next.has(t))),
    ...tokenPuts(type, id, [...next].filter((t) => !old.has(t))),
  ];
}

export function userTokens(u: Pick<UserItem, 'username' | 'displayName' | 'settings' | 'status'>): string[] {
  if (u.status !== 'active' || u.settings.profileVisibility === 'private' || !u.username) return [];
  return searchTokens(u.username, u.displayName);
}

/** Apply many writes in chunks (non-atomic across chunks). Used for index maintenance and purges. */
export async function writeAll(deps: Deps, ops: TransactOp[]): Promise<void> {
  for (let i = 0; i < ops.length; i += 25) await deps.table.transact(ops.slice(i, i + 25));
}

export async function deleteKeys(deps: Deps, ks: Key[]): Promise<void> {
  await writeAll(deps, ks.map((k) => ({ delete: k })));
}

export async function notify(
  deps: Deps,
  to: string,
  n: { kind: NotificationView['kind']; actorId: string | null; text: string; link: string },
): Promise<void> {
  if (n.actorId && n.actorId === to) return;
  const now = deps.now();
  await deps.table.put({
    ...keys.notification(to, newId(now.getTime())),
    type: 'notification',
    kind: n.kind,
    actorId: n.actorId,
    text: n.text,
    link: n.link,
    createdAt: now.toISOString(),
    ttl: Math.floor(now.getTime() / 1000) + 90 * 86400,
  });
}
