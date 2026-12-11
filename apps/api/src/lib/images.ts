/**
 * Image upload hardening without native dependencies:
 *  - identify the format from magic bytes (never trust the declared content type),
 *  - read dimensions from the header and enforce limits,
 *  - strip metadata segments (EXIF incl. GPS, XMP, IPTC, comments, text chunks).
 *
 * The web client also re-encodes images through a canvas before upload, which drops metadata;
 * this server-side pass is the guarantee. Pixel data is never decoded here.
 */

export type ImageFormat = 'jpeg' | 'png' | 'webp';

export interface SanitizedImage {
  format: ImageFormat;
  contentType: string;
  width: number;
  height: number;
  bytes: Uint8Array;
}

export class ImageRejected extends Error {}

const CONTENT_TYPES: Record<ImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export function detectFormat(b: Uint8Array): ImageFormat | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  return null;
}

function ascii(b: Uint8Array, at: number, len: number): string {
  return String.fromCharCode(...b.subarray(at, at + len));
}

const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u32be = (b: Uint8Array, i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
const u32le = (b: Uint8Array, i: number) => b[i]! + (b[i + 1]! << 8) + (b[i + 2]! << 16) + ((b[i + 3]! << 24) >>> 0);
const u24le = (b: Uint8Array, i: number) => b[i]! + (b[i + 1]! << 8) + (b[i + 2]! << 16);

/** JPEG: keep APP0 (JFIF), APP2 (ICC), APP14 (Adobe) and all image segments; drop the rest of APPn and COM. */
function stripJpeg(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const out: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  let width = 0;
  let height = 0;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new ImageRejected('Malformed JPEG');
    let marker = b[i + 1]!;
    while (marker === 0xff) {
      i++;
      marker = b[i + 1]!;
    }
    if (marker === 0xd9) {
      out.push(b.subarray(i, i + 2));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > b.length) throw new ImageRejected('Truncated JPEG');
    const len = u16be(b, i + 2);
    const end = i + 2 + len;
    if (len < 2 || end > b.length) throw new ImageRejected('Truncated JPEG');
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      height = u16be(b, i + 5);
      width = u16be(b, i + 7);
    }
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = !(isApp && marker !== 0xe0 && marker !== 0xe2 && marker !== 0xee) && marker !== 0xfe;
    if (marker === 0xda) {
      // Start of scan: the rest is entropy-coded data up to EOI.
      out.push(b.subarray(i));
      break;
    }
    if (keep) out.push(b.subarray(i, end));
    i = end;
  }
  return { bytes: concat(out), width, height };
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  let width = 0;
  let height = 0;
  let sawEnd = false;
  while (i + 12 <= b.length) {
    const len = u32be(b, i);
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + len;
    if (end > b.length) throw new ImageRejected('Truncated PNG');
    if (type === 'IHDR') {
      width = u32be(b, i + 8);
      height = u32be(b, i + 12);
    }
    if (!PNG_DROP.has(type)) out.push(b.subarray(i, end));
    i = end;
    if (type === 'IEND') {
      sawEnd = true;
      break;
    }
  }
  if (!sawEnd) throw new ImageRejected('Truncated PNG');
  return { bytes: concat(out), width, height };
}

function stripWebp(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const chunks: Uint8Array[] = [];
  let i = 12;
  let width = 0;
  let height = 0;
  while (i + 8 <= b.length) {
    const fourcc = ascii(b, i, 4);
    const size = u32le(b, i + 4);
    const end = i + 8 + size + (size % 2);
    if (i + 8 + size > b.length) throw new ImageRejected('Truncated WebP');
    if (fourcc === 'VP8X') {
      const chunk = b.slice(i, Math.min(end, b.length));
      chunk[8] = chunk[8]! & ~0x0c; // clear EXIF (0x08) and XMP (0x04) flags
      width = u24le(b, i + 12) + 1;
      height = u24le(b, i + 15) + 1;
      chunks.push(chunk);
    } else if (fourcc === 'VP8 ' && !width) {
      width = u16le(b, i + 14) & 0x3fff;
      height = u16le(b, i + 16) & 0x3fff;
      chunks.push(b.subarray(i, Math.min(end, b.length)));
    } else if (fourcc === 'VP8L' && !width) {
      const bits = u32le(b, i + 9);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
      chunks.push(b.subarray(i, Math.min(end, b.length)));
    } else if (fourcc !== 'EXIF' && fourcc !== 'XMP ') {
      chunks.push(b.subarray(i, Math.min(end, b.length)));
    }
    i = end;
  }
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 12));
  const riffSize = body.length + 4;
  header[4] = riffSize & 0xff;
  header[5] = (riffSize >> 8) & 0xff;
  header[6] = (riffSize >> 16) & 0xff;
  header[7] = (riffSize >>> 24) & 0xff;
  return { bytes: concat([header, body]), width, height };
}

const u16le = (b: Uint8Array, i: number) => b[i]! + (b[i + 1]! << 8);

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function sanitizeImage(
  input: Uint8Array,
  limits: { maxBytes: number; maxDimension: number },
): SanitizedImage {
  if (input.length === 0) throw new ImageRejected('Empty file');
  if (input.length > limits.maxBytes) throw new ImageRejected('Image is too large');
  const format = detectFormat(input);
  if (!format) throw new ImageRejected('Only JPEG, PNG and WebP images are supported');
  const stripped = format === 'jpeg' ? stripJpeg(input) : format === 'png' ? stripPng(input) : stripWebp(input);
  if (!stripped.width || !stripped.height) throw new ImageRejected('Could not read image dimensions');
  if (stripped.width > limits.maxDimension || stripped.height > limits.maxDimension) {
    throw new ImageRejected(`Images can be at most ${limits.maxDimension}px on each side`);
  }
  return { format, contentType: CONTENT_TYPES[format], ...stripped };
}

/** True if any metadata marker NearCircle strips is still present (used by tests). */
export function hasMetadata(b: Uint8Array): boolean {
  const text = Buffer.from(b).toString('latin1');
  return /Exif\0\0|eXIf|tEXt|iTXt|zTXt|EXIF|XMP |http:\/\/ns\.adobe\.com\/xap/.test(text);
}
