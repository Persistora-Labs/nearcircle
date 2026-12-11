import { describe, expect, it } from 'vitest';
import {
  CONTENT_CELL_PRECISION,
  cellCenter,
  coverCircle,
  distanceBucket,
  encodeGeohash,
  geohashBounds,
  haversineKm,
  planRadiusQuery,
  snapToCell,
} from '../src/geo';
import { cleanText, extractHashtags, searchTokens, slugify, usernameProblem } from '../src/text';

const CARY = { lat: 35.7915, lng: -78.7811 };
const DURHAM = { lat: 35.994, lng: -78.8986 };

describe('geohash', () => {
  it('encodes known reference points', () => {
    // Reference value from the original geohash specification examples.
    expect(encodeGeohash(57.64911, 10.40744, 11)).toBe('u4pruydqqvj');
    expect(encodeGeohash(CARY.lat, CARY.lng, 6)).toHaveLength(6);
  });

  it('decodes to bounds that contain the original point', () => {
    const cell = encodeGeohash(CARY.lat, CARY.lng, 6);
    const b = geohashBounds(cell);
    expect(CARY.lat).toBeGreaterThanOrEqual(b.minLat);
    expect(CARY.lat).toBeLessThanOrEqual(b.maxLat);
    expect(CARY.lng).toBeGreaterThanOrEqual(b.minLng);
    expect(CARY.lng).toBeLessThanOrEqual(b.maxLng);
  });

  it('snapping discards precision: two homes on the same block share one cell center', () => {
    const a = snapToCell({ lat: 35.79151, lng: -78.78112 }, CONTENT_CELL_PRECISION);
    const b = snapToCell({ lat: 35.79158, lng: -78.78119 }, CONTENT_CELL_PRECISION);
    expect(a.cell).toBe(b.cell);
    expect(a.center).toEqual(b.center);
  });

  it('measures distances with haversine', () => {
    expect(haversineKm(CARY, DURHAM)).toBeGreaterThan(24);
    expect(haversineKm(CARY, DURHAM)).toBeLessThan(26);
  });
});

describe('radius planning', () => {
  it('covers a circle with a bounded number of partitions', () => {
    const origin = encodeGeohash(CARY.lat, CARY.lng, 6);
    for (const miles of [1, 5, 10, 25, 50, 100]) {
      const plan = planRadiusQuery(origin, miles * 1.609344);
      expect(plan.cells.length).toBeGreaterThan(0);
      expect(plan.cells.length).toBeLessThanOrEqual(32);
    }
  });

  it('includes the partition of every point inside the radius', () => {
    const origin = encodeGeohash(CARY.lat, CARY.lng, 6);
    const center = cellCenter(origin);
    const radiusKm = 40;
    const plan = planRadiusQuery(origin, radiusKm);
    // Sample points on rings inside the radius.
    for (let angle = 0; angle < 360; angle += 15) {
      for (const frac of [0.2, 0.6, 0.98]) {
        const d = (radiusKm * frac) / 111.32;
        const lat = center.lat + d * Math.cos((angle * Math.PI) / 180);
        const lng = center.lng + (d * Math.sin((angle * Math.PI) / 180)) / Math.cos((center.lat * Math.PI) / 180);
        if (haversineKm(center, { lat, lng }) > radiusKm) continue;
        expect(plan.cells).toContain(encodeGeohash(lat, lng, plan.precision));
      }
    }
  });

  it('handles the antimeridian', () => {
    const cells = coverCircle({ lat: 0, lng: 179.99 }, 30, 4);
    expect(cells.some((c) => cellCenter(c).lng < 0)).toBe(true);
    expect(cells.some((c) => cellCenter(c).lng > 0)).toBe(true);
  });

  it('works near the poles without exploding', () => {
    // Fan-out stays bounded: near the poles the API answers with a clear error instead.
    expect(() => coverCircle({ lat: 89.5, lng: 10 }, 100, 3, 32)).toThrow(RangeError);
  });
});

describe('distance buckets', () => {
  it('never reveals exact distances', () => {
    expect(distanceBucket(0.3, 'mi')).toBe('Within 1 mi');
    expect(distanceBucket(7, 'mi')).toBe('Within 5 mi');
    expect(distanceBucket(12, 'km')).toBe('Within 15 km');
    expect(distanceBucket(500, 'mi')).toBe('100+ mi');
  });
});

describe('text', () => {
  it('strips control and bidi override characters', () => {
    expect(cleanText('he‮llo\u0007  world')).toBe('hello world');
    expect(cleanText('a\r\n\r\n\r\n\r\nb', { multiline: true })).toBe('a\n\nb');
  });

  it('extracts hashtags', () => {
    expect(extractHashtags('Saturday #Badminton at Bond Park #cary #badminton')).toEqual(['badminton', 'cary']);
    expect(extractHashtags('email me at a#b and &#39;')).toEqual([]);
  });

  it('validates usernames', () => {
    expect(usernameProblem('maya_runs')).toBeNull();
    expect(usernameProblem('ab')).toMatch(/at least/);
    expect(usernameProblem('admin')).toMatch(/reserved/);
    expect(usernameProblem('nearcircle_official')).toMatch(/reserved/);
    expect(usernameProblem('bad..dots')).toMatch(/consecutive/);
    expect(usernameProblem('_edge')).toMatch(/letters/);
  });

  it('slugifies and tokenizes', () => {
    expect(slugify('Raleigh Badminton Players!')).toBe('raleigh-badminton-players');
    expect(slugify('Café Crème')).toBe('cafe-creme');
    expect(searchTokens('The Triangle Software Engineers')).toEqual(['triangle', 'software', 'engineers']);
  });
});
