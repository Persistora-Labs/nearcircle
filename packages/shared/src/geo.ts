/**
 * Privacy-preserving geographic helpers built on geohash (see docs/adr/0004-geohash-location-privacy.md).
 *
 * Rules enforced here and relied upon everywhere else:
 *  - Precise coordinates are snapped to a coarse cell before they leave the device or touch storage.
 *  - Distances shown to people are buckets ("Within 5 mi"), never exact values.
 *  - Radius queries become a bounded set of cell partitions; no scans.
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const EARTH_RADIUS_KM = 6371.0088;
export const KM_PER_MILE = 1.609344;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Bounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** Precision used to store content (activities, posts, circles): ~1.2 km x 0.6 km cells. */
export const CONTENT_CELL_PRECISION = 6;
/** Precision used for people discovery and a person's home area: ~4.9 km x 4.9 km cells. */
export const PEOPLE_CELL_PRECISION = 5;
/** Partition precisions for the two geo indexes. */
export const FINE_INDEX_PRECISION = 4; // ~39 km x 19.5 km at the equator
export const COARSE_INDEX_PRECISION = 3; // ~156 km x 156 km at the equator

export function isValidLatLng(p: LatLng): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    p.lng >= -180 &&
    p.lng <= 180
  );
}

export function encodeGeohash(lat: number, lng: number, precision: number): string {
  if (!isValidLatLng({ lat, lng })) throw new RangeError('Invalid coordinates');
  if (!Number.isInteger(precision) || precision < 1 || precision > 12) {
    throw new RangeError('Precision must be an integer from 1 to 12');
  }
  let minLat = -90;
  let maxLat = 90;
  let minLng = -180;
  let maxLng = 180;
  let hash = '';
  let bit = 0;
  let ch = 0;
  let evenBit = true;
  while (hash.length < precision) {
    if (evenBit) {
      const mid = (minLng + maxLng) / 2;
      if (lng >= mid) {
        ch = (ch << 1) | 1;
        minLng = mid;
      } else {
        ch = ch << 1;
        maxLng = mid;
      }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        minLat = mid;
      } else {
        ch = ch << 1;
        maxLat = mid;
      }
    }
    evenBit = !evenBit;
    if (++bit === 5) {
      hash += BASE32.charAt(ch);
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

export function isGeohash(value: string, precision?: number): boolean {
  if (precision !== undefined && value.length !== precision) return false;
  if (value.length < 1 || value.length > 12) return false;
  for (const c of value) if (!BASE32.includes(c)) return false;
  return true;
}

export function geohashBounds(hash: string): Bounds {
  if (!isGeohash(hash)) throw new RangeError('Invalid geohash');
  let minLat = -90;
  let maxLat = 90;
  let minLng = -180;
  let maxLng = 180;
  let evenBit = true;
  for (const c of hash) {
    const idx = BASE32.indexOf(c);
    for (let n = 4; n >= 0; n--) {
      const bitN = (idx >> n) & 1;
      if (evenBit) {
        const mid = (minLng + maxLng) / 2;
        if (bitN === 1) minLng = mid;
        else maxLng = mid;
      } else {
        const mid = (minLat + maxLat) / 2;
        if (bitN === 1) minLat = mid;
        else maxLat = mid;
      }
      evenBit = !evenBit;
    }
  }
  return { minLat, maxLat, minLng, maxLng };
}

/** Center of a cell. This is the only "point" NearCircle ever stores or computes distances from. */
export function cellCenter(hash: string): LatLng {
  const b = geohashBounds(hash);
  return { lat: (b.minLat + b.maxLat) / 2, lng: (b.minLng + b.maxLng) / 2 };
}

/** Snap a precise coordinate to the center of its cell. Run this on the client before sending. */
export function snapToCell(point: LatLng, precision: number): { cell: string; center: LatLng } {
  const cell = encodeGeohash(point.lat, point.lng, precision);
  return { cell, center: cellCenter(cell) };
}

export function cellSize(precision: number): { latDeg: number; lngDeg: number } {
  const bits = precision * 5;
  const lngBits = Math.ceil(bits / 2);
  const latBits = Math.floor(bits / 2);
  return { latDeg: 180 / 2 ** latBits, lngDeg: 360 / 2 ** lngBits };
}

const toRad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Shortest distance from a point to a cell rectangle (0 if inside). */
function distanceToBoundsKm(p: LatLng, b: Bounds): number {
  const lat = Math.min(Math.max(p.lat, b.minLat), b.maxLat);
  let lng = p.lng;
  if (lng < b.minLng || lng > b.maxLng) {
    // Pick whichever edge is closer, accounting for the antimeridian.
    const dMin = Math.abs(((p.lng - b.minLng + 540) % 360) - 180);
    const dMax = Math.abs(((p.lng - b.maxLng + 540) % 360) - 180);
    lng = dMin < dMax ? b.minLng : b.maxLng;
  }
  return haversineKm(p, { lat, lng });
}

/**
 * Cells at `precision` whose rectangle intersects the circle (center, radiusKm).
 * Handles the antimeridian and polar caps. Throws if the cover would exceed `maxCells`
 * so callers pick a coarser precision instead of fanning out unbounded queries.
 */
export function coverCircle(center: LatLng, radiusKm: number, precision: number, maxCells = 64): string[] {
  if (!isValidLatLng(center)) throw new RangeError('Invalid center');
  if (!(radiusKm > 0)) throw new RangeError('Radius must be positive');
  const { latDeg, lngDeg } = cellSize(precision);
  const dLat = radiusKm / 111.32;
  const minLat = Math.max(-90, center.lat - dLat);
  const maxLat = Math.min(90, center.lat + dLat);
  const maxAbsLat = Math.max(Math.abs(minLat), Math.abs(maxLat));
  const cosLat = Math.cos(toRad(Math.min(89.9, maxAbsLat)));
  const dLng = Math.min(180, radiusKm / (111.32 * cosLat));
  const cells = new Set<string>();
  const latSteps = Math.ceil((maxLat - minLat) / latDeg) + 1;
  const lngSteps = Math.ceil((2 * dLng) / lngDeg) + 1;
  if (latSteps * lngSteps > maxCells * 4) {
    throw new RangeError('Radius too large for precision');
  }
  for (let i = 0; i <= latSteps; i++) {
    const lat = Math.min(maxLat, minLat + i * latDeg);
    for (let j = 0; j <= lngSteps; j++) {
      let lng = center.lng - dLng + j * lngDeg;
      if (lng > center.lng + dLng) lng = center.lng + dLng;
      lng = ((((lng + 180) % 360) + 360) % 360) - 180;
      const safeLat = Math.min(89.999999, Math.max(-89.999999, lat));
      const cell = encodeGeohash(safeLat, lng, precision);
      if (!cells.has(cell) && distanceToBoundsKm(center, geohashBounds(cell)) <= radiusKm) {
        cells.add(cell);
      }
    }
  }
  if (cells.size > maxCells) throw new RangeError('Radius too large for precision');
  return [...cells].sort();
}

/** Radius choices offered in the UI. `null` means global. */
export const RADIUS_CHOICES_MI = [1, 5, 10, 25, 50, 100] as const;
export const RADIUS_CHOICES_KM = [2, 5, 10, 25, 50, 100, 150] as const;
export const MAX_RADIUS_KM = 161; // 100 miles

export function toKm(value: number, unit: 'mi' | 'km'): number {
  return unit === 'mi' ? value * KM_PER_MILE : value;
}

/** Picks which geo index (and partition precision) serves a radius. */
export function indexPrecisionForRadius(radiusKm: number): number {
  return radiusKm <= 45 ? FINE_INDEX_PRECISION : COARSE_INDEX_PRECISION;
}

/** Plan the partitions for a nearby query. Content is matched against its own cell center. */
export function planRadiusQuery(originCell: string, radiusKm: number): { precision: number; cells: string[] } {
  const origin = cellCenter(originCell);
  let precision = indexPrecisionForRadius(radiusKm);
  try {
    return { precision, cells: coverCircle(origin, radiusKm, precision, 32) };
  } catch {
    precision = COARSE_INDEX_PRECISION;
    return { precision, cells: coverCircle(origin, radiusKm, precision, 32) };
  }
}

const MI_BUCKETS = [1, 3, 5, 10, 25, 50, 100];
const KM_BUCKETS = [2, 5, 10, 15, 25, 50, 100, 150];

/**
 * Convert a cell-to-cell distance into a coarse, human label.
 * Both points are cell centers, so the result can never be more precise than the cells themselves.
 */
export function distanceBucket(km: number, unit: 'mi' | 'km'): string {
  const value = unit === 'mi' ? km / KM_PER_MILE : km;
  const buckets = unit === 'mi' ? MI_BUCKETS : KM_BUCKETS;
  for (const b of buckets) if (value <= b) return `Within ${b} ${unit}`;
  return `${buckets[buckets.length - 1]}+ ${unit}`;
}

export function bucketBetweenCells(a: string, b: string, unit: 'mi' | 'km'): string {
  return distanceBucket(haversineKm(cellCenter(a), cellCenter(b)), unit);
}
