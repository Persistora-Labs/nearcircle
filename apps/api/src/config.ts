import { randomBytes } from 'node:crypto';

export type Stage = 'local' | 'test' | 'staging' | 'production';
export type AuthMode = 'dev' | 'cognito';

export interface Config {
  stage: Stage;
  authMode: AuthMode;
  /** HS256 secret for local development tokens. Never set outside local/test. */
  devJwtSecret: Uint8Array | null;
  cognito: { region: string; userPoolId: string; clientId: string } | null;
  cursorSecret: Uint8Array;
  ipHashSalt: string;
  /** Allowed browser origins for CORS. */
  allowedOrigins: string[];
  /** Base URL used for share links (the web app). */
  publicBaseUrl: string;
  /** Base URL that media keys are served from. */
  mediaBaseUrl: string;
  tableName: string | null;
  mediaBucket: string | null;
  /** SQS queue for account purges. Unset: purges run inline (local, tests, or before the queue exists). */
  purgeQueueUrl: string | null;
}

const required = (env: NodeJS.ProcessEnv, name: string): string => {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const stage = (env.STAGE ?? 'local') as Stage;
  if (!['local', 'test', 'staging', 'production'].includes(stage)) throw new Error(`Unknown STAGE ${stage}`);
  const deployed = stage === 'staging' || stage === 'production';
  const authMode = (env.AUTH_MODE ?? (deployed ? 'cognito' : 'dev')) as AuthMode;

  // Hard guard: development sign-in can never be enabled in a deployed environment.
  if (deployed && authMode === 'dev') throw new Error('AUTH_MODE=dev is not allowed in staging or production');

  const secret = (name: string) =>
    env[name] ? Buffer.from(env[name]!, 'utf8') : deployed ? Buffer.from(required(env, name)) : randomBytes(32);

  return {
    stage,
    authMode,
    devJwtSecret: authMode === 'dev' ? secret('DEV_JWT_SECRET') : null,
    cognito:
      authMode === 'cognito'
        ? {
            region: required(env, 'COGNITO_REGION'),
            userPoolId: required(env, 'COGNITO_USER_POOL_ID'),
            clientId: required(env, 'COGNITO_CLIENT_ID'),
          }
        : null,
    cursorSecret: secret('CURSOR_SECRET'),
    ipHashSalt: env.IP_HASH_SALT ?? (deployed ? required(env, 'IP_HASH_SALT') : 'local-salt'),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
    publicBaseUrl: env.PUBLIC_BASE_URL ?? 'http://localhost:5173',
    mediaBaseUrl: env.MEDIA_BASE_URL ?? 'http://localhost:8787/media',
    tableName: env.TABLE_NAME ?? null,
    mediaBucket: env.MEDIA_BUCKET ?? null,
    purgeQueueUrl: env.PURGE_QUEUE_URL || null,
  };
}
