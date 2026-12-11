import type { Deps, PurgeQueue } from '../context';
import { isId } from '../lib/ids';
import { purgeAccount, type PurgeResult } from './accounts';

/** The SQS message body for one account purge. Only the pseudonymous account id travels. */
export const purgeMessage = (uid: string) => JSON.stringify({ type: 'account.purge', uid });

function purgeMessageUid(body: string): string | null {
  try {
    const m = JSON.parse(body) as { type?: unknown; uid?: unknown };
    return m?.type === 'account.purge' && typeof m.uid === 'string' && isId(m.uid) ? m.uid : null;
  } catch {
    return null;
  }
}

const log = (level: 'info' | 'warn' | 'error', fields: Record<string, unknown>) =>
  console[level](JSON.stringify({ level, ...fields }));

/**
 * Runs the purge in-process (local development, tests, and AWS before the queue exists).
 * A failure is logged and the account stays on the pending list (runbook: resume pending purges);
 * the tombstone already hides it, so the request still succeeds.
 */
export function inlinePurgeQueue(deps: () => Deps): PurgeQueue {
  return {
    mode: 'inline',
    async enqueue(uid) {
      try {
        await purgeAccount(deps(), uid);
      } catch (e) {
        log('error', { msg: 'account purge failed; it stays pending', uid, error: String(e) });
      }
    },
  };
}

export interface PurgeRecord {
  messageId: string;
  body: string;
}

export type SqsEvent = { Records: (PurgeRecord & { eventSource?: string })[] };

/** True for an SQS trigger batch; API Gateway events (and anything else) go to the HTTP app. */
export function isSqsEvent(event: unknown): event is SqsEvent {
  const records = (event as { Records?: { eventSource?: unknown }[] } | null)?.Records;
  return Array.isArray(records) && records.length > 0 && records.every((r) => r?.eventSource === 'aws:sqs');
}

/**
 * SQS batch handler (ReportBatchItemFailures). A failed message returns to the queue after its
 * visibility timeout and is retried; after maxReceiveCount attempts it moves to the dead-letter
 * queue. Malformed messages are dropped (they can never succeed).
 */
export async function handlePurgeMessages(
  deps: Deps,
  records: PurgeRecord[],
): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> {
  const batchItemFailures: { itemIdentifier: string }[] = [];
  for (const r of records) {
    const uid = purgeMessageUid(r.body);
    if (!uid) {
      log('warn', { msg: 'dropping malformed purge message', messageId: r.messageId });
      continue;
    }
    try {
      const result: PurgeResult = await purgeAccount(deps, uid);
      log('info', { msg: 'account purge', uid, result, messageId: r.messageId });
    } catch (e) {
      log('error', { msg: 'account purge failed; will retry', uid, messageId: r.messageId, error: String(e) });
      batchItemFailures.push({ itemIdentifier: r.messageId });
    }
  }
  return { batchItemFailures };
}
