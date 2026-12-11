import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32, lowercase

/**
 * Last random part issued per recently used timestamp, so interleaved clocks stay monotonic.
 * Bounded, least recently used evicted first: a timestamp still in use is never dropped and
 * re-randomized (which would sort its next id before the earlier ones half the time).
 */
const recent = new Map<number, number[]>();
const RECENT_MAX = 64;

/**
 * Time-sortable identifiers (ULID layout: 48-bit ms timestamp + 80 random bits, base32).
 * Lexicographic order equals creation order, so ids double as sort keys. Within the same
 * millisecond the random part is incremented (monotonic ULID), so order is still preserved —
 * even when ids for other timestamps are generated in between.
 */
export function newId(now = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let random = recent.get(now);
  if (random) {
    // Increment the 16-digit base32 random part.
    for (let i = random.length - 1; i >= 0; i--) {
      if (random[i]! < 31) {
        random[i]!++;
        break;
      }
      random[i] = 0;
    }
    recent.delete(now); // re-insert to mark it most recently used
    recent.set(now, random);
  } else {
    random = Array.from(randomBytes(16), (b) => b % 32);
    random[0] = random[0]! % 16; // headroom so increments never overflow
    recent.set(now, random);
    if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value!);
  }
  return time + random.map((d) => ALPHABET[d]).join('');
}

export const ID_PATTERN = /^[0-9a-hjkmnp-tv-z]{26}$/;

export function isId(value: string): boolean {
  return ID_PATTERN.test(value);
}
