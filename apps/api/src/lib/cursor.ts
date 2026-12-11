import { createHmac, timingSafeEqual } from 'node:crypto';
import { badRequest } from './errors';

/**
 * Opaque, signed pagination cursors. Signing stops clients from forging start keys
 * (for example to walk a partition they could not otherwise reach).
 */
export class CursorCodec {
  constructor(private readonly secret: Uint8Array) {}

  encode(scope: string, value: unknown): string {
    const body = Buffer.from(JSON.stringify({ s: scope, v: value })).toString('base64url');
    return `${body}.${this.sign(body)}`;
  }

  decode<T>(scope: string, cursor: string | undefined | null): T | undefined {
    if (!cursor) return undefined;
    const [body, sig] = cursor.split('.');
    if (!body || !sig || cursor.length > 2048) throw badRequest('Invalid cursor');
    const expected = Buffer.from(this.sign(body));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw badRequest('Invalid cursor');
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { s: string; v: T };
    if (parsed.s !== scope) throw badRequest('Invalid cursor');
    return parsed.v;
  }

  private sign(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('base64url').slice(0, 22);
  }
}
