import type { Settings } from '@nearcircle/shared';
import type { z } from 'zod';
import type { Config } from './config';
import { badRequest } from './lib/errors';
import type { CursorCodec } from './lib/cursor';
import type { MediaStore } from './lib/media';
import type { Table } from './store/table';

export interface Identity {
  provider: 'dev' | 'cognito' | 'test';
  subject: string;
  email?: string;
}

export interface Viewer {
  uid: string;
  username: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended' | 'deleted';
  onboarded: boolean;
  /** Private content cell (precision 6). Used only as this viewer's own query origin. */
  cell: string | null;
  interests: string[];
  settings: Settings;
  createdAt: string;
}

export interface IdentityAdmin {
  /** Remove the sign-in identity at the identity provider (account deletion). */
  deleteIdentity(identity: { provider: string; subject: string }): Promise<void>;
}

/**
 * Where account purges go after the tombstone is written: SQS in AWS, in-process locally.
 * `enqueue` resolving means the purge will run (or already ran); throwing means it was not
 * queued and the caller may undo the tombstone.
 */
export interface PurgeQueue {
  readonly mode: 'sqs' | 'inline';
  enqueue(uid: string): Promise<void>;
}

export interface Deps {
  config: Config;
  table: Table;
  cursors: CursorCodec;
  media: MediaStore;
  identityAdmin: IdentityAdmin;
  purgeQueue: PurgeQueue;
  verifyToken: (token: string) => Promise<Identity>;
  now: () => Date;
}

export type AppEnv = {
  Variables: {
    identity: Identity | null;
    viewer: Viewer | null;
    requestId: string;
    ip: string;
  };
};

export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join('.') || '_';
    if (!fields[path]) fields[path] = issue.message;
  }
  throw badRequest('Please check the highlighted fields', fields);
}
