import { KM_PER_MILE, MAX_RADIUS_KM, toKm } from '@nearcircle/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../context';
import { badRequest } from '../lib/errors';

/** Radius in km, or 'global'. Accepts the viewer's unit (mi by default). */
export function radiusKm(c: Context<AppEnv>, fallbackMi = 10): number | 'global' {
  const raw = c.req.query('radius');
  if (raw === 'global') return 'global';
  const unitParam = c.req.query('unit');
  const unit = unitParam === 'km' || unitParam === 'mi' ? unitParam : (c.get('viewer')?.settings.distanceUnit ?? 'mi');
  const value = raw === undefined ? (unit === 'mi' ? fallbackMi : Math.round(fallbackMi * KM_PER_MILE)) : Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw badRequest('Invalid radius');
  return Math.min(MAX_RADIUS_KM, toKm(value, unit));
}

export function pageSize(c: Context<AppEnv>, def = 20, max = 50): number {
  const raw = c.req.query('limit');
  if (!raw) return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw badRequest('Invalid limit');
  return Math.min(n, max);
}
