import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type Condition,
  ConditionFailedError,
  type Item,
  type Key,
  type QueryResult,
  type QuerySpec,
  type Table,
  type TransactOp,
  type UpdateSpec,
  indexKeys,
} from './table';

/** Builds expression strings with safe placeholders; user data never reaches the expression text. */
export class ExpressionBuilder {
  names: Record<string, string> = {};
  values: Record<string, unknown> = {};
  private n = 0;
  private v = 0;
  private nameIndex = new Map<string, string>();

  name(attr: string): string {
    const existing = this.nameIndex.get(attr);
    if (existing) return existing;
    const ph = `#n${this.n++}`;
    this.names[ph] = attr;
    this.nameIndex.set(attr, ph);
    return ph;
  }

  value(v: unknown): string {
    const ph = `:v${this.v++}`;
    this.values[ph] = v;
    return ph;
  }

  condition(c: Condition): string {
    if ('and' in c) return `(${c.and.map((x) => this.condition(x)).join(' AND ')})`;
    if ('or' in c) return `(${c.or.map((x) => this.condition(x)).join(' OR ')})`;
    if ('exists' in c) return `attribute_exists(${this.name(c.exists)})`;
    if ('notExists' in c) return `attribute_not_exists(${this.name(c.notExists)})`;
    const right = 'attrRef' in c ? this.name(c.attrRef) : this.value(c.value);
    return `${this.name(c.attr)} ${c.op} ${right}`;
  }

  update(spec: UpdateSpec): string {
    const parts: string[] = [];
    const sets = Object.entries(spec.set ?? {}).filter(([, v]) => v !== undefined);
    const removes = [
      ...(spec.remove ?? []),
      ...Object.entries(spec.set ?? {})
        .filter(([, v]) => v === undefined)
        .map(([k]) => k),
    ];
    if (sets.length) parts.push(`SET ${sets.map(([k, v]) => `${this.name(k)} = ${this.value(v)}`).join(', ')}`);
    const adds = Object.entries(spec.add ?? {});
    if (adds.length) parts.push(`ADD ${adds.map(([k, v]) => `${this.name(k)} ${this.value(v)}`).join(', ')}`);
    if (removes.length) parts.push(`REMOVE ${removes.map((k) => this.name(k)).join(', ')}`);
    return parts.join(' ');
  }

  params() {
    return {
      ...(Object.keys(this.names).length ? { ExpressionAttributeNames: this.names } : {}),
      ...(Object.keys(this.values).length ? { ExpressionAttributeValues: this.values } : {}),
    };
  }
}

const isConditional = (e: unknown) => {
  const name = (e as { name?: string })?.name;
  if (name === 'ConditionalCheckFailedException') return true;
  if (name === 'TransactionCanceledException') {
    const reasons = (e as { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons ?? [];
    return reasons.some((r) => r.Code === 'ConditionalCheckFailed');
  }
  return false;
};

export class DynamoTable implements Table {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    client?: DynamoDBClient,
  ) {
    this.doc = DynamoDBDocumentClient.from(client ?? new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true, convertClassInstanceToMap: false },
    });
  }

  async get(key: Key): Promise<Item | undefined> {
    const out = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: { pk: key.pk, sk: key.sk } }),
    );
    return out.Item as Item | undefined;
  }

  async batchGet(keys: Key[]): Promise<Item[]> {
    const unique = [...new Map(keys.map((k) => [`${k.pk}\u0000${k.sk}`, { pk: k.pk, sk: k.sk }])).values()];
    const out: Item[] = [];
    for (let i = 0; i < unique.length; i += 100) {
      let request: Record<string, { Keys: Key[] }> | undefined = {
        [this.tableName]: { Keys: unique.slice(i, i + 100) },
      };
      for (let attempt = 0; request && attempt < 5; attempt++) {
        const res = await this.doc.send(new BatchGetCommand({ RequestItems: request }));
        out.push(...((res.Responses?.[this.tableName] ?? []) as Item[]));
        const pending = res.UnprocessedKeys?.[this.tableName]?.Keys as Key[] | undefined;
        request = pending?.length ? { [this.tableName]: { Keys: pending } } : undefined;
        if (request) await new Promise((r) => setTimeout(r, 25 * 2 ** attempt));
      }
      if (request) throw new Error('BatchGet left unprocessed keys after retries');
    }
    return out;
  }

  async put(item: Item, condition?: Condition): Promise<void> {
    const b = new ExpressionBuilder();
    const cond = condition ? b.condition(condition) : undefined;
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ...(cond ? { ConditionExpression: cond, ...b.params() } : {}),
        }),
      );
    } catch (e) {
      if (isConditional(e)) throw new ConditionFailedError();
      throw e;
    }
  }

  async update(key: Key, spec: UpdateSpec, condition?: Condition): Promise<Item> {
    const b = new ExpressionBuilder();
    const expr = b.update(spec);
    const cond = condition ? b.condition(condition) : undefined;
    try {
      const out = await this.doc.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: key.pk, sk: key.sk },
          UpdateExpression: expr,
          ...(cond ? { ConditionExpression: cond } : {}),
          ...b.params(),
          ReturnValues: 'ALL_NEW',
        }),
      );
      return out.Attributes as Item;
    } catch (e) {
      if (isConditional(e)) throw new ConditionFailedError();
      throw e;
    }
  }

  async delete(key: Key, condition?: Condition): Promise<Item | undefined> {
    const b = new ExpressionBuilder();
    const cond = condition ? b.condition(condition) : undefined;
    try {
      const out = await this.doc.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: key.pk, sk: key.sk },
          ...(cond ? { ConditionExpression: cond, ...b.params() } : {}),
          ReturnValues: 'ALL_OLD',
        }),
      );
      return out.Attributes as Item | undefined;
    } catch (e) {
      if (isConditional(e)) throw new ConditionFailedError();
      throw e;
    }
  }

  async query(spec: QuerySpec): Promise<QueryResult> {
    const b = new ExpressionBuilder();
    const keys = spec.index ? indexKeys(spec.index) : { pk: 'pk', sk: 'sk' };
    let expr = `${b.name(keys.pk)} = ${b.value(spec.pk)}`;
    const r = spec.sk;
    if (r) {
      const sk = b.name(keys.sk);
      if (r.beginsWith !== undefined) expr += ` AND begins_with(${sk}, ${b.value(r.beginsWith)})`;
      else if (r.between) expr += ` AND ${sk} BETWEEN ${b.value(r.between[0])} AND ${b.value(r.between[1])}`;
      else if (r.gt !== undefined && r.lt !== undefined) {
        // DynamoDB has no open interval; BETWEEN is inclusive, so callers' exclusive bounds are applied after.
        expr += ` AND ${sk} BETWEEN ${b.value(r.gt)} AND ${b.value(r.lt)}`;
      } else if (r.gt !== undefined) expr += ` AND ${sk} > ${b.value(r.gt)}`;
      else if (r.gte !== undefined) expr += ` AND ${sk} >= ${b.value(r.gte)}`;
      else if (r.lt !== undefined) expr += ` AND ${sk} < ${b.value(r.lt)}`;
      else if (r.lte !== undefined) expr += ` AND ${sk} <= ${b.value(r.lte)}`;
    }
    const out = await this.doc.send(
      new QueryCommand({
        TableName: this.tableName,
        ...(spec.index ? { IndexName: spec.index } : {}),
        KeyConditionExpression: expr,
        ...b.params(),
        ScanIndexForward: spec.forward !== false,
        ...(spec.limit ? { Limit: spec.limit } : {}),
        ...(spec.startAfter ? { ExclusiveStartKey: spec.startAfter } : {}),
      }),
    );
    let items = (out.Items ?? []) as Item[];
    if (r && r.gt !== undefined && r.lt !== undefined) {
      items = items.filter((i) => {
        const v = String(i[keys.sk]);
        return v > r.gt! && v < r.lt!;
      });
    }
    return {
      items,
      ...(out.LastEvaluatedKey ? { lastKey: out.LastEvaluatedKey as Record<string, string> } : {}),
    };
  }

  async transact(ops: TransactOp[]): Promise<void> {
    if (ops.length === 0) return;
    const items = ops.map((op) => {
      const b = new ExpressionBuilder();
      if ('put' in op) {
        const cond = op.condition ? b.condition(op.condition) : undefined;
        return {
          Put: {
            TableName: this.tableName,
            Item: op.put,
            ...(cond ? { ConditionExpression: cond, ...b.params() } : {}),
          },
        };
      }
      if ('update' in op) {
        const expr = b.update(op.spec);
        const cond = op.condition ? b.condition(op.condition) : undefined;
        return {
          Update: {
            TableName: this.tableName,
            Key: { pk: op.update.pk, sk: op.update.sk },
            UpdateExpression: expr,
            ...(cond ? { ConditionExpression: cond } : {}),
            ...b.params(),
          },
        };
      }
      if ('delete' in op) {
        const cond = op.condition ? b.condition(op.condition) : undefined;
        return {
          Delete: {
            TableName: this.tableName,
            Key: { pk: op.delete.pk, sk: op.delete.sk },
            ...(cond ? { ConditionExpression: cond, ...b.params() } : {}),
          },
        };
      }
      const cond = b.condition(op.condition);
      return {
        ConditionCheck: {
          TableName: this.tableName,
          Key: { pk: op.check.pk, sk: op.check.sk },
          ConditionExpression: cond,
          ...b.params(),
        },
      };
    });
    try {
      await this.doc.send(new TransactWriteCommand({ TransactItems: items }));
    } catch (e) {
      if (isConditional(e)) throw new ConditionFailedError();
      throw e;
    }
  }
}
