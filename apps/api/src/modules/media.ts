import { LIMITS } from '@nearcircle/shared';
import { Hono } from 'hono';
import type { AppEnv, Deps } from '../context';
import { badRequest } from '../lib/errors';
import { rateLimit } from '../lib/guards';
import { newId } from '../lib/ids';
import { ImageRejected, sanitizeImage } from '../lib/images';
import { MEDIA_KEY } from '../lib/media';
import { viewerOf } from '../http/middleware';

const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' } as const;

export function mediaRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  /**
   * Upload a single image as the raw request body. The server identifies the format from its
   * bytes, enforces size and dimension limits and strips metadata (EXIF/GPS, XMP, text chunks)
   * before storing. Returns a key to attach to a post or avatar.
   */
  r.post('/media/:purpose{avatar|post}', async (c) => {
    const v = viewerOf(c, { onboarded: false, write: true });
    await rateLimit(deps, 'upload', v.uid);
    const declared = Number(c.req.header('content-length') ?? '0');
    if (declared > LIMITS.imageBytesMax) throw badRequest('Images can be at most 1.5 MB');
    const body = new Uint8Array(await c.req.arrayBuffer());
    try {
      const img = sanitizeImage(body, { maxBytes: LIMITS.imageBytesMax, maxDimension: LIMITS.imageDimensionMax });
      const folder = c.req.param('purpose') === 'avatar' ? 'avatars' : 'posts';
      const key = `${folder}/${v.uid}/${newId()}.${EXT[img.format]}`;
      await deps.media.put(key, img.bytes, img.contentType);
      return c.json({ key, url: `${deps.config.mediaBaseUrl}/${key}`, width: img.width, height: img.height }, 201);
    } catch (e) {
      if (e instanceof ImageRejected) throw badRequest(e.message);
      throw e;
    }
  });

  return r;
}

/** Local development only: serve stored media (CloudFront serves S3 in AWS). */
export function localMediaServer(deps: Deps) {
  const r = new Hono();
  r.get('/media/*', async (c) => {
    const key = c.req.path.slice('/media/'.length);
    if (!MEDIA_KEY.test(key)) return c.notFound();
    const file = await deps.media.get(key);
    if (!file) return c.notFound();
    return c.body(file.bytes as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': file.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'",
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
  });
  return r;
}
