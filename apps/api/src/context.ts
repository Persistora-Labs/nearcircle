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

export interface Deps {
  config: Config;
  table: Table;
  cursors: CursorCodec;
  media: MediaStore;
  identityAdmin: IdentityAdmin;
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
