import { LIMITS, RESERVED_USERNAMES } from './constants';

// Control characters except tab/newline, plus bidi overrides that can disguise text (Trojan Source style).
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;

/**
 * Normalizes user-entered text. Output is still untrusted: the web app renders it as text
 * (never as HTML), and the API never interpolates it into queries.
 */
export function cleanText(input: string, opts: { multiline?: boolean } = {}): string {
  let s = input.normalize('NFC').replace(CONTROL, '');
  if (opts.multiline) {
    s = s.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  } else {
    s = s.replace(/\s+/g, ' ');
  }
  return s.trim();
}

const HASHTAG = /(?:^|[^\p{L}\p{N}_&])#([\p{L}\p{N}_]{2,40})/gu;

export function extractHashtags(text: string): string[] {
  const tags = new Set<string>();
  for (const m of text.matchAll(HASHTAG)) {
    if (m[1]) tags.add(m[1].toLowerCase());
    if (tags.size >= LIMITS.hashtagsMax) break;
  }
  return [...tags];
}

export const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9_.]*[a-z0-9])?$/;

export function usernameProblem(raw: string): string | null {
  const u = raw.toLowerCase();
  if (u.length < LIMITS.usernameMin) return `Use at least ${LIMITS.usernameMin} characters`;
  if (u.length > LIMITS.usernameMax) return `Use at most ${LIMITS.usernameMax} characters`;
  if (!USERNAME_PATTERN.test(u)) return 'Use letters, numbers, dots and underscores';
  if (u.includes('..')) return 'Avoid consecutive dots';
  if (RESERVED_USERNAMES.has(u) || /nearcircle|admin|moderator|official/.test(u)) {
    return 'That username is reserved';
  }
  return null;
}

export function slugify(input: string, max = 48): string {
  const s = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return s || 'circle';
}

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'this', 'that', 'are', 'you', 'our', 'your', 'a', 'an', 'of', 'in', 'on', 'at', 'to']);

/** Search tokens for the low-cost prefix index (see docs/architecture/data-model.md#search). */
export function searchTokens(...parts: Array<string | undefined>): string[] {
  const tokens = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    const words = part
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u);
    for (const w of words) {
      if (w.length >= 2 && !STOP_WORDS.has(w)) tokens.add(w.slice(0, 30));
      if (tokens.size >= 12) return [...tokens];
    }
  }
  return [...tokens];
}

export function normalizeQuery(q: string): string {
  return searchTokens(q)[0] ?? '';
}
