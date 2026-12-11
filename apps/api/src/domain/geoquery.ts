import { FINE_INDEX_PRECISION, planRadiusQuery } from '@nearcircle/shared';
import type { Deps } from '../context';
import { badRequest } from '../lib/errors';
import { geoPk } from '../store/keys';
import type { Item } from '../store/table';
import { kmBetween } from './views';

export interface GeoQuery {
  type: 'ACT' | 'POST' | 'CIRCLE';
  originCell: string;
  radiusKm: number;
  /** true: ascending sort keys (upcoming activities); false: newest first. */
  forward: boolean;
  /** Exclusive seek position from a previous page. */
  after?: string;
  /** Inclusive lower bound for ascending queries (e.g. "two hours ago"). */
  floor?: string;
  pageSize: number;
  accept?: (item: Item) => boolean;
}

/**
 * Radius search as a k-way merge over a bounded set of geo partitions (never a scan).
 *
 * Correctness note: when a partition returns a full page it may hold more rows we have not
 * seen, so we only emit rows up to the earliest such "horizon" and resume from there.
 */
export async function geoQuery(deps: Deps, q: GeoQuery): Promise<{ items: Item[]; next: string | null }> {
  let plan: { precision: number; cells: string[] };
  try {
    plan = planRadiusQuery(q.originCell, q.radiusKm);
  } catch {
    // Only reachable near the poles, where longitude cells collapse.
    throw badRequest('Nearby search is not available this close to the poles. Try Global.');
  }
  const { precision, cells } = plan;
  const index = precision === FINE_INDEX_PRECISION ? 'gsi1' : 'gsi2';
  const skAttr = `${index}sk`;
  const limit = Math.min(100, q.pageSize * 2);
  const sk = (i: Item) => String(i[skAttr]);

  const range = q.forward
    ? q.after
      ? { gt: q.after }
      : q.floor
        ? { gte: q.floor }
        : undefined
    : q.after
      ? { lt: q.after }
      : undefined;

  const results = await Promise.all(
    cells.map((cell) =>
      deps.table.query({
        index,
        pk: index === 'gsi1' ? geoPk.fine(q.type, cell) : geoPk.coarse(q.type as 'ACT', cell),
        ...(range ? { sk: range } : {}),
        forward: q.forward,
        limit,
      }),
    ),
  );

  let horizon: string | null = null;
  for (const r of results) {
    if (r.items.length < limit) continue;
    const last = sk(r.items[r.items.length - 1]!);
    if (horizon === null || (q.forward ? last < horizon : last > horizon)) horizon = last;
  }

  let merged = results.flatMap((r) => r.items);
  merged.sort((a, b) => (q.forward ? cmp(sk(a), sk(b)) : cmp(sk(b), sk(a))));
  if (horizon !== null) {
    const h = horizon;
    merged = merged.filter((i) => (q.forward ? sk(i) <= h : sk(i) >= h));
  }

  const accepted: Item[] = [];
  for (const item of merged) {
    if (accepted.length === q.pageSize) {
      return { items: accepted, next: sk(accepted[accepted.length - 1]!) };
    }
    const cell = item.cell as string | null;
    if (!cell || kmBetween(q.originCell, cell) > q.radiusKm) continue;
    if (q.accept && !q.accept(item)) continue;
    accepted.push(item);
  }
  return { items: accepted, next: horizon };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
