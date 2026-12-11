import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  type Condition,
  ConditionFailedError,
  INDEXES,
  type IndexName,
  type Item,
  type Key,
  type QueryResult,
  type QuerySpec,
  type SkRange,
  type Table,
  type TransactOp,
  type UpdateSpec,
  indexKeys,
} from './table';

const SEP = '\u0000';
const keyOf = (k: Key) => `${k.pk}${SEP}${k.sk}`;
const clone = <T>(v: T): T => structuredClone(v);

/**
 * In-memory implementation with DynamoDB-like semantics (sorted sort keys, sparse indexes,
 * conditional writes, transactions). Used for local development and tests only.
 * Optionally snapshots to a JSON file so `npm run dev` keeps data across restarts.
 */
export class MemoryTable implements Table {
  private items = new Map<string, Item>();
  private partitions = new Map<string, Set<string>>();
  private indexParts = new Map<IndexName, Map<string, Set<string>>>(INDEXES.map((i) => [i, new Map()]));
  private saveTimer: NodeJS.Timeout | undefined;

  constructor(private readonly file?: string) {
    if (file && existsSync(file)) {
      const data = JSON.parse(readFileSync(file, 'utf8')) as Item[];
      for (const item of data) this.write(item);
    }
  }

  get size(): number {
    return this.items.size;
  }

  async get(key: Key): Promise<Item | undefined> {
    const item = this.items.get(keyOf(key));
    return item ? clone(item) : undefined;
  }

  async batchGet(keys: Key[]): Promise<Item[]> {
    const out: Item[] = [];
    const seen = new Set<string>();
    for (const k of keys) {
      const id = keyOf(k);
      if (seen.has(id)) continue;
      seen.add(id);
      const item = this.items.get(id);
      if (item) out.push(clone(item));
    }
    return out;
  }

  async put(item: Item, condition?: Condition): Promise<void> {
    this.check(item, condition);
    this.write(clone(item));
    this.scheduleSave();
  }

  async update(key: Key, spec: UpdateSpec, condition?: Condition): Promise<Item> {
    const current = this.items.get(keyOf(key));
    this.check(key, condition);
    const next = applyUpdate(current ? clone(current) : { ...key }, spec);
    this.write(next);
    this.scheduleSave();
    return clone(next);
  }

  async delete(key: Key, condition?: Condition): Promise<Item | undefined> {
    this.check(key, condition);
    const old = this.items.get(keyOf(key));
    if (old) this.remove(old);
    this.scheduleSave();
    return old ? clone(old) : undefined;
  }

  async query(spec: QuerySpec): Promise<QueryResult> {
    const ids = spec.index
      ? this.indexParts.get(spec.index)?.get(spec.pk)
      : this.partitions.get(spec.pk);
    if (!ids || ids.size === 0) return { items: [] };
    const skAttr = spec.index ? indexKeys(spec.index).sk : 'sk';
    let rows = [...ids].map((id) => this.items.get(id)!).filter((it) => matchSk(String(it[skAttr]), spec.sk));
    rows.sort((a, b) => {
      const c = cmp(String(a[skAttr]), String(b[skAttr]));
      return c !== 0 ? c : cmp(keyOf(a), keyOf(b));
    });
    if (spec.forward === false) rows.reverse();
    if (spec.startAfter) {
      const after = spec.startAfter;
      const idx = rows.findIndex((r) => r.pk === after.pk && r.sk === after.sk);
      rows = idx >= 0 ? rows.slice(idx + 1) : rows;
    }
    const limit = spec.limit ?? 1000;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const lastKey =
      rows.length > limit && last
        ? {
            pk: last.pk,
            sk: last.sk,
            ...(spec.index
              ? { [indexKeys(spec.index).pk]: String(last[indexKeys(spec.index).pk]), [skAttr]: String(last[skAttr]) }
              : {}),
          }
        : undefined;
    return { items: page.map(clone), ...(lastKey ? { lastKey } : {}) };
  }

  async transact(ops: TransactOp[]): Promise<void> {
    if (ops.length > 100) throw new Error('Transactions are limited to 100 operations');
    const touched = new Set<string>();
    for (const op of ops) {
      const k = 'put' in op ? op.put : 'update' in op ? op.update : 'delete' in op ? op.delete : op.check;
      const id = keyOf(k);
      if (touched.has(id)) throw new Error('Transaction touches the same item twice');
      touched.add(id);
      this.check(k, op.condition);
    }
    for (const op of ops) {
      if ('put' in op) this.write(clone(op.put));
      else if ('update' in op) {
        const current = this.items.get(keyOf(op.update));
        this.write(applyUpdate(current ? clone(current) : { ...op.update }, op.spec));
      } else if ('delete' in op) {
        const old = this.items.get(keyOf(op.delete));
        if (old) this.remove(old);
      }
    }
    this.scheduleSave();
  }

  /** Flush pending snapshot writes (used on shutdown). */
  flush(): void {
    if (!this.file) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify([...this.items.values()]));
    renameSync(tmp, this.file);
  }

  private scheduleSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 250);
    this.saveTimer.unref?.();
  }

  private check(key: Key, condition?: Condition) {
    if (!condition) return;
    const current = this.items.get(keyOf(key));
    if (!evaluate(condition, current)) throw new ConditionFailedError();
  }

  private write(item: Item) {
    const id = keyOf(item);
    const old = this.items.get(id);
    if (old) this.remove(old);
    this.items.set(id, item);
    addTo(this.partitions, item.pk, id);
    for (const index of INDEXES) {
      const { pk, sk } = indexKeys(index);
      if (typeof item[pk] === 'string' && typeof item[sk] === 'string') {
        addTo(this.indexParts.get(index)!, item[pk] as string, id);
      }
    }
  }

  private remove(item: Item) {
    const id = keyOf(item);
    this.items.delete(id);
    removeFrom(this.partitions, item.pk, id);
    for (const index of INDEXES) {
      const { pk } = indexKeys(index);
      if (typeof item[pk] === 'string') removeFrom(this.indexParts.get(index)!, item[pk] as string, id);
    }
  }
}

function addTo(map: Map<string, Set<string>>, k: string, id: string) {
  let set = map.get(k);
  if (!set) map.set(k, (set = new Set()));
  set.add(id);
}

function removeFrom(map: Map<string, Set<string>>, k: string, id: string) {
  const set = map.get(k);
  if (!set) return;
  set.delete(id);
  if (set.size === 0) map.delete(k);
}

/** Byte-order comparison, matching DynamoDB for the ASCII keys NearCircle uses. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function matchSk(sk: string, r?: SkRange): boolean {
  if (!r) return true;
  if (r.beginsWith !== undefined && !sk.startsWith(r.beginsWith)) return false;
  if (r.gt !== undefined && !(sk > r.gt)) return false;
  if (r.gte !== undefined && !(sk >= r.gte)) return false;
  if (r.lt !== undefined && !(sk < r.lt)) return false;
  if (r.lte !== undefined && !(sk <= r.lte)) return false;
  if (r.between && !(sk >= r.between[0] && sk <= r.between[1])) return false;
  return true;
}

function compare(left: unknown, op: string, right: unknown): boolean {
  if (left === undefined || right === undefined) return op === '<>' ? left !== right : false;
  if (typeof left !== typeof right) return op === '<>';
  const l = left as number | string;
  const r = right as number | string;
  switch (op) {
    case '=':
      return l === r;
    case '<>':
      return l !== r;
    case '<':
      return l < r;
    case '<=':
      return l <= r;
    case '>':
      return l > r;
    case '>=':
      return l >= r;
    default:
      return false;
  }
}

export function evaluate(c: Condition, item: Item | undefined): boolean {
  if ('and' in c) return c.and.every((x) => evaluate(x, item));
  if ('or' in c) return c.or.some((x) => evaluate(x, item));
  if ('exists' in c) return item !== undefined && item[c.exists] !== undefined;
  if ('notExists' in c) return item === undefined || item[c.notExists] === undefined;
  const left = item?.[c.attr];
  const right = 'attrRef' in c ? item?.[c.attrRef] : c.value;
  return compare(left, c.op, right);
}

export function applyUpdate(item: Item, spec: UpdateSpec): Item {
  for (const [k, v] of Object.entries(spec.set ?? {})) {
    if (v === undefined) delete item[k];
    else item[k] = v;
  }
  for (const [k, v] of Object.entries(spec.add ?? {})) {
    item[k] = (typeof item[k] === 'number' ? (item[k] as number) : 0) + v;
  }
  for (const k of spec.remove ?? []) delete item[k];
  return item;
}
