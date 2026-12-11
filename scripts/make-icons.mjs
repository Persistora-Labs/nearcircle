#!/usr/bin/env node
/**
 * Renders the NearCircle mark (apps/web/public/logo.svg) to the PNG icons a PWA needs, with no
 * native dependencies: the shapes are simple enough to rasterize analytically with supersampling.
 *
 *   node scripts/make-icons.mjs
 *
 * Keep the geometry in sync with logo.svg and src/ui/Logo.tsx.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'web', 'public', 'icons');

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const G0 = hex('#14a68c');
const G1 = hex('#0c6a5d');
const WHITE = [255, 255, 255];
const MARIGOLD = hex('#f5a524');
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Colour of the mark at logo-space point (x, y) in [0, 64], or null if transparent. */
function sample(x, y, { rounded }) {
  if (x < 0 || y < 0 || x > 64 || y > 64) return null;
  if (rounded) {
    const r = 16;
    const cx = Math.min(Math.max(x, r), 64 - r);
    const cy = Math.min(Math.max(y, r), 64 - r);
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return null;
  }
  let c = mix(G0, G1, Math.min(1, Math.max(0, (x + y) / 128)));
  const ring = Math.hypot(x - 29, y - 35);
  if (ring >= 12 && ring <= 18) c = WHITE;
  const dot = Math.hypot(x - 43.5, y - 20.5);
  if (dot <= 6) c = MARIGOLD;
  else if (dot <= 9) c = G1;
  return c;
}

/**
 * @param size   output pixel size (square unless width/height given)
 * @param scale  fraction of the canvas the mark occupies (maskable icons need a safe zone)
 */
function render({ width, height, scale = 1, rounded = true, background = null }) {
  const px = Buffer.alloc(width * height * 4);
  const markSize = Math.min(width, height) * scale;
  const ox = (width - markSize) / 2;
  const oy = (height - markSize) / 2;
  const SS = 4;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((i + (sx + 0.5) / SS - ox) / markSize) * 64;
          const y = ((j + (sy + 0.5) / SS - oy) / markSize) * 64;
          let c = sample(x, y, { rounded });
          if (!c && background) c = typeof background === 'function' ? background(i / width, j / height) : background;
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a += 255;
          }
        }
      }
      const n = SS * SS;
      const o = (j * width + i) * 4;
      // Store un-premultiplied colour: average over covered samples only.
      const cov = a / 255;
      px[o] = cov ? Math.round(r / cov) : 0;
      px[o + 1] = cov ? Math.round(g / cov) : 0;
      px[o + 2] = cov ? Math.round(b / cov) : 0;
      px[o + 3] = Math.round(a / n);
    }
  }
  return encodePng(width, height, px);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
const teal = (u, v) => mix(G0, G1, Math.min(1, (u + v) / 2));
const outputs = {
  'icon-192.png': render({ width: 192, height: 192 }),
  'icon-512.png': render({ width: 512, height: 512 }),
  // Maskable: full-bleed background, mark inside the 80% safe zone.
  'maskable-512.png': render({ width: 512, height: 512, scale: 0.72, rounded: false, background: teal }),
  // iOS ignores transparency: full-bleed square.
  'apple-touch-icon.png': render({ width: 180, height: 180, rounded: false }),
  // Social preview: mark on a teal canvas (text is added by the page title/description).
  'og.png': render({ width: 1200, height: 630, scale: 0.5, background: teal }),
};
for (const [name, png] of Object.entries(outputs)) {
  writeFileSync(join(OUT, name), png);
  console.log(`wrote icons/${name} (${png.length} bytes)`);
}
