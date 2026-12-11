/**
 * The storage contract for NearCircle's single DynamoDB table.
 *
 * Every access pattern in docs/architecture/data-model.md is expressed through this interface.
 * Two implementations exist: MemoryTable (local development and tests) and DynamoTable (AWS).
 * Keep the surface small: if a feature needs a scan, it needs a new key design instead.
 */

export interface Key {
  pk: string;
  sk: string;
}

export type Item = Key & Record<string, unknown>;

export const INDEXES = ['gsi1', 'gsi2', 'gsi3', 'gsi4', 'gsi5'] as const;
export type IndexName = (typeof INDEXES)[number];

export type CompareOp = '=' | '<>' | '<' | '<=' | '>' | '>=';

export type Condition =
  | { exists: string }
  | { notExists: string }
  | { attr: string; op: CompareOp; value: string | number | boolean }
  | { attr: string; op: CompareOp; attrRef: string }
  | { and: Condition[] }
  | { or: Condition[] };

export interface UpdateSpec {
  set?: Record<string, unknown>;
  add?: Record<string, number>;
  remove?: string[];
}

export interface SkRange {
  beginsWith?: string;
  gt?: string;
  gte?: string;
  lt?: string;
  lte?: string;
  between?: [string, string];
}

export interface QuerySpec {
  index?: IndexName;
  pk: string;
  sk?: SkRange;
  /** Ascending when true (default). */
  forward?: boolean;
  limit?: number;
  startAfter?: Record<string, string>;
}

export interface QueryResult {
  items: Item[];
  lastKey?: Record<string, string>;
}

export type TransactOp =
  | { put: Item; condition?: Condition }
  | { update: Key; spec: UpdateSpec; condition?: Condition }
  | { delete: Key; condition?: Condition }
  | { check: Key; condition: Condition };

export interface Table {
  get(key: Key): Promise<Item | undefined>;
  batchGet(keys: Key[]): Promise<Item[]>;
  put(item: Item, condition?: Condition): Promise<void>;
  /** Returns the item after the update. */
  update(key: Key, spec: UpdateSpec, condition?: Condition): Promise<Item>;
  /** Returns the deleted item, if any. */
  delete(key: Key, condition?: Condition): Promise<Item | undefined>;
  query(spec: QuerySpec): Promise<QueryResult>;
  /** All-or-nothing; at most 100 operations. */
  transact(ops: TransactOp[]): Promise<void>;
}

export class ConditionFailedError extends Error {
  constructor(message = 'Condition failed') {
    super(message);
    this.name = 'ConditionFailedError';
  }
}

export function isConditionFailed(e: unknown): e is ConditionFailedError {
  return e instanceof ConditionFailedError;
}

export const indexKeys = (index: IndexName) => ({ pk: `${index}pk`, sk: `${index}sk` });
