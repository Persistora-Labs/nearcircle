import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { ZodError } from 'zod';
import type { AppEnv, Deps } from './context';
import { authMiddleware } from './http/middleware';
import { ApiError } from './lib/errors';
import { newId } from './lib/ids';
import { activitiesRoutes } from './modules/activities';
import { circlesRoutes } from './modules/circles';
import { discoverRoutes } from './modules/discover';
import { mediaRoutes } from './modules/media';
import { postsRoutes } from './modules/posts';
import { safetyRoutes } from './modules/safety';
import { usersRoutes } from './modules/users';

export function createApp(deps: Deps, opts: { getIp?: (c: unknown) => string } = {}) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    c.set('requestId', c.req.header('x-request-id')?.slice(0, 64) || newId());
    c.set('ip', opts.getIp?.(c) ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown');
    await next();
    c.header('X-Request-Id', c.get('requestId'));
  });

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      crossOriginResourcePolicy: 'same-site',
      strictTransportSecurity: 'max-age=63072000; includeSubDomains; preload',
      referrerPolicy: 'no-referrer',
    }),
  );

  app.use(
    '/v1/*',
    cors({
      origin: (origin) => (deps.config.allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
      exposeHeaders: ['X-Request-Id'],
      maxAge: 600,
    }),
  );

  // JSON bodies are small; uploads get their own (still bounded) allowance.
  app.use('/v1/media/*', bodyLimit({ maxSize: 1_600_000, onError: (c) => c.json({ error: { code: 'too_large', message: 'Images can be at most 1.5 MB' } }, 413) }));
  app.use('/v1/*', async (c, next) => {
    if (c.req.path.startsWith('/v1/media/')) return next();
    return bodyLimit({ maxSize: 64 * 1024, onError: (cc) => cc.json({ error: { code: 'too_large', message: 'Request is too large' } }, 413) })(c, next);
  });

  app.use('/v1/*', async (c, next) => {
    await next();
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  app.use('/v1/*', authMiddleware(deps));

  app.get('/health', (c) => c.json({ ok: true, stage: deps.config.stage }));
  app.get('/v1/health', (c) => c.json({ ok: true }));

  app.route('/v1', usersRoutes(deps));
  app.route('/v1', activitiesRoutes(deps));
  app.route('/v1', postsRoutes(deps));
  app.route('/v1', circlesRoutes(deps));
  app.route('/v1', discoverRoutes(deps));
  app.route('/v1', safetyRoutes(deps));
  app.route('/v1', mediaRoutes(deps));

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found' } }, 404));

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      return c.json({ error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) } }, err.status);
    }
    if (err instanceof ZodError) {
      return c.json({ error: { code: 'bad_request', message: 'Invalid request' } }, 400);
    }
    if (err instanceof SyntaxError) {
      return c.json({ error: { code: 'bad_request', message: 'Malformed JSON' } }, 400);
    }
    // Never leak internals; correlate through the request id in logs.
    console.error(JSON.stringify({ level: 'error', requestId: c.get('requestId'), path: c.req.path, error: String(err), stack: (err as Error).stack }));
    return c.json({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } }, 500);
  });

  return app;
}
