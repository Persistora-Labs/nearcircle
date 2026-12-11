import { describe, expect, it } from 'vitest';
import { hasMetadata, sanitizeImage } from '../src/lib/images';
import { activityBody, setup } from './helpers';

describe('blocking', () => {
  it('hides content both ways, severs follows and prevents re-following', async () => {
    const t = setup();
    const a = await t.user('alice');
    const b = await t.user('bob');
    await t.call('POST', `/v1/users/${a.id}/follow`, { token: b.token });
    const post = await t.call('POST', '/v1/posts', { token: b.token, body: { body: 'bob says hi to the neighborhood' } });
    const act = await t.call('POST', '/v1/activities', { token: b.token, body: activityBody(t.nowIso()) });
    expect((await t.call('GET', '/v1/feed?type=nearby', { token: a.token })).body.items).toHaveLength(1);

    expect((await t.call('POST', `/v1/users/${b.id}/block`, { token: a.token })).status).toBe(200);
    expect((await t.call('GET', '/v1/feed?type=nearby', { token: a.token })).body.items).toHaveLength(0);
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: a.token })).status).toBe(404);
    expect((await t.call('GET', '/v1/activities/nearby', { token: a.token })).body.items).toHaveLength(0);
    // The blocked side cannot see or interact either.
    const aPost = await t.call('POST', '/v1/posts', { token: a.token, body: { body: 'alice posting after block' } });
    expect((await t.call('GET', `/v1/posts/${aPost.body.post.id}`, { token: b.token })).status).toBe(404);
    expect((await t.call('POST', `/v1/users/${a.id}/follow`, { token: b.token })).status).toBe(403);
    expect((await t.call('POST', `/v1/activities/${act.body.activity.id}/join`, { token: a.token })).status).toBe(404);
    const alice = await t.call('GET', '/v1/users/alice', { token: a.token });
    expect(alice.body.profile.followerCount).toBe(0);
    expect((await t.call('GET', '/v1/me/blocks', { token: a.token })).body.items[0].id).toBe(b.id);
  });
});

describe('reports and moderation', () => {
  it('deduplicates reports, auto-hides after three reporters, and lets admins resolve', async () => {
    const t = setup();
    const author = await t.user('troll');
    const reporters = await Promise.all(['rep1', 'rep2', 'rep3'].map((n) => t.user(n)));
    const admin = await t.user('mod_person');
    await t.makeAdmin(admin.id);
    const post = await t.call('POST', '/v1/posts', { token: author.token, body: { body: 'something abusive here' } });
    const target = { targetType: 'post', targetId: post.body.post.id, reason: 'harassment' };

    expect((await t.call('POST', '/v1/reports', { token: author.token, body: target })).status).toBe(400);
    expect((await t.call('POST', '/v1/reports', { token: reporters[0]!.token, body: target })).status).toBe(201);
    expect((await t.call('POST', '/v1/reports', { token: reporters[0]!.token, body: target })).body.duplicate).toBe(true);
    await t.call('POST', '/v1/reports', { token: reporters[1]!.token, body: target });
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: reporters[1]!.token })).status).toBe(200);
    await t.call('POST', '/v1/reports', { token: reporters[2]!.token, body: target });
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: reporters[1]!.token })).status).toBe(404);

    expect((await t.call('GET', '/v1/admin/reports', { token: reporters[0]!.token })).status).toBe(403);
    const queue = await t.call('GET', '/v1/admin/reports', { token: admin.token });
    expect(queue.body.items).toHaveLength(3);
    expect(queue.body.items[0].targetStatus).toBe('hidden');

    const resolve = await t.call('POST', `/v1/admin/reports/${queue.body.items[0].id}/resolve`, {
      token: admin.token,
      body: { action: 'suspend_user', note: 'Repeated harassment' },
    });
    expect(resolve.status).toBe(200);
    expect((await t.call('GET', '/v1/admin/reports', { token: admin.token })).body.items).toHaveLength(2);
    const blocked = await t.call('POST', '/v1/posts', { token: author.token, body: { body: 'trying again after suspension' } });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('account_suspended');
  });

  it('supports emergency takedown with an audit trail', async () => {
    const t = setup();
    const author = await t.user('author');
    const admin = await t.user('staffer');
    await t.makeAdmin(admin.id);
    const post = await t.call('POST', '/v1/posts', { token: author.token, body: { body: 'doxxing someone, remove now' } });
    const res = await t.call('POST', '/v1/admin/takedown', {
      token: admin.token,
      body: { targetType: 'post', targetId: post.body.post.id, reason: 'Shares private information' },
    });
    expect(res.status).toBe(200);
    expect((await t.call('GET', `/v1/posts/${post.body.post.id}`, { token: admin.token })).body.post.status).toBe('removed');
    const audit = await t.table.query({ pk: `AUDIT#${t.nowIso().slice(0, 10).replaceAll('-', '')}` });
    expect(audit.items.some((i) => i.action === 'admin.takedown')).toBe(true);
    expect(JSON.stringify(audit.items)).not.toContain('doxxing');
  });
});

describe('image uploads', () => {
  const exifJpeg = () => {
    const app1Payload = Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from('GPSLatitude=35.7915;GPSLongitude=-78.7811')]);
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), u16(app1Payload.length + 2), app1Payload]);
    const app0Payload = Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1');
    const app0 = Buffer.concat([Buffer.from([0xff, 0xe0]), u16(app0Payload.length + 2), app0Payload]);
    const sofPayload = Buffer.from([8, 0, 10, 0, 20, 1, 1, 0x11, 0]); // 20x10, 1 component
    const sof = Buffer.concat([Buffer.from([0xff, 0xc0]), u16(sofPayload.length + 2), sofPayload]);
    const sos = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9]);
    return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, sof, sos]));
  };

  it('strips EXIF (including GPS) from JPEG', () => {
    const input = exifJpeg();
    expect(hasMetadata(input)).toBe(true);
    const out = sanitizeImage(input, { maxBytes: 1_500_000, maxDimension: 1600 });
    expect(out.format).toBe('jpeg');
    expect(out.width).toBe(20);
    expect(out.height).toBe(10);
    expect(hasMetadata(out.bytes)).toBe(false);
    expect(Buffer.from(out.bytes).toString('latin1')).not.toContain('GPS');
  });

  it('strips text chunks from PNG and rejects non-images and oversize dimensions', () => {
    const ihdr = chunk('IHDR', Buffer.from([0, 0, 0, 4, 0, 0, 0, 3, 8, 2, 0, 0, 0]));
    const text = chunk('tEXt', Buffer.from('Comment\0home address 12 Main St'));
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, text, chunk('IDAT', Buffer.from([1, 2, 3])), chunk('IEND', Buffer.alloc(0))]);
    const out = sanitizeImage(new Uint8Array(png), { maxBytes: 1_500_000, maxDimension: 1600 });
    expect(Buffer.from(out.bytes).toString('latin1')).not.toContain('Main St');
    expect(out.width).toBe(4);
    expect(() => sanitizeImage(new Uint8Array(Buffer.from('<svg onload=alert(1)>')), { maxBytes: 1e6, maxDimension: 1600 })).toThrow(/Only JPEG/);
    expect(() => sanitizeImage(new Uint8Array(png), { maxBytes: 1e6, maxDimension: 3 })).toThrow(/at most/);
  });

  it('accepts uploads through the API and serves only sanitized bytes', async () => {
    const t = setup();
    const a = await t.user('photographer');
    const res = await t.app.request('/v1/media/post', {
      method: 'POST',
      headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'image/jpeg' },
      body: exifJpeg(),
    });
    expect(res.status).toBe(201);
    const { key } = (await res.json()) as { key: string };
    expect(key.startsWith(`posts/${a.id}/`)).toBe(true);
    expect(hasMetadata(t.media.files.get(key)!.bytes)).toBe(false);
    const post = await t.call('POST', '/v1/posts', { token: a.token, body: { body: '', imageKeys: [key] } });
    expect(post.status).toBe(201);
    const stolen = await t.call('POST', '/v1/posts', { token: (await t.user('thief')).token, body: { body: 'x', imageKeys: [key] } });
    expect(stolen.status).toBe(400);
  });
});

function u16(n: number) {
  return Buffer.from([(n >> 8) & 0xff, n & 0xff]);
}

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
}
