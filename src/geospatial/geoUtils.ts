import type { LatLng } from '@/types/disaster';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers between two coordinates.
 */
export function haversineDistanceKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Total path distance in km along an ordered sequence of waypoints.
 */
export function computeRouteDistanceKm(waypoints: LatLng[]): number {
  if (waypoints.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < waypoints.length; i += 1) {
    const prev = waypoints[i - 1];
    const curr = waypoints[i];
    if (prev && curr) {
      total += haversineDistanceKm(prev, curr);
    }
  }
  return total;
}

/**
 * Estimate UAV flight minutes including loiter/capture overhead and wind degradation.
 */
export function estimateSortieMinutes(
  distanceKm: number,
  cruiseSpeedKmh = 54,
  captureLoiterMin = 6,
  weatherDegradationPct = 0,
): number {
  const effectiveSpeed = Math.max(18, cruiseSpeedKmh * (1 - weatherDegradationPct / 100));
  const transitMin = (distanceKm / effectiveSpeed) * 60;
  return Math.round((transitMin + captureLoiterMin) * 10) / 10;
}

/**
 * Computes centroid of a polygon.
 */
export function computeCentroid(points: LatLng[]): LatLng {
  if (points.length === 0) return { lat: 0, lng: 0 };
  const sum = points.reduce(
    (acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }),
    { lat: 0, lng: 0 },
  );
  return {
    lat: sum.lat / points.length,
    lng: sum.lng / points.length,
  };
}
