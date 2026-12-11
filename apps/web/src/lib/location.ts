import { CONTENT_CELL_PRECISION, PLACES, type Place, haversineKm, snapToCell } from '@nearcircle/shared';

export interface AreaChoice {
  cell: string;
  areaLabel: string;
}

export const placeLabel = (p: Place) => (p.region ? `${p.name}, ${p.region}` : p.name);

export function areaFromPlace(p: Place): AreaChoice {
  return { cell: snapToCell(p, CONTENT_CELL_PRECISION).cell, areaLabel: placeLabel(p) };
}

/**
 * Ask the browser for an approximate position and snap it to a ~1 km cell *on the device*.
 * The precise coordinates never leave this function.
 */
export function locateApproximately(): Promise<AreaChoice> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Location is not available in this browser'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const { cell } = snapToCell(point, CONTENT_CELL_PRECISION);
        const nearest = PLACES.map((p) => ({ p, d: haversineKm(point, p) })).sort((a, b) => a.d - b.d)[0];
        const areaLabel = nearest && nearest.d < 40 ? `Near ${placeLabel(nearest.p)}` : 'Your area';
        resolve({ cell, areaLabel });
      },
      (err) => reject(new Error(err.code === err.PERMISSION_DENIED ? 'Location permission was declined' : 'Could not get your location')),
      { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 10_000 },
    );
  });
}
