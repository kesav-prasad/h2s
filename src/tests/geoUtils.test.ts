import { describe, expect, it } from 'vitest';
import {
  computeCentroid,
  computeRouteDistanceKm,
  estimateSortieMinutes,
  haversineDistanceKm,
} from '@/geospatial/geoUtils';

describe('geoUtils', () => {
  it('computes zero distance for identical points and realistic km for delta points', () => {
    const p1 = { lat: 16.465, lng: 80.755 };
    const p2 = { lat: 16.432, lng: 80.848 };
    expect(haversineDistanceKm(p1, p1)).toBe(0);
    const dist = haversineDistanceKm(p1, p2);
    expect(dist).toBeGreaterThan(9);
    expect(dist).toBeLessThan(12);
  });

  it('sums multi-waypoint route distances and adjusts flight time for headwinds', () => {
    const waypoints = [
      { lat: 16.465, lng: 80.755 },
      { lat: 16.448, lng: 80.812 },
      { lat: 16.432, lng: 80.848 },
    ];
    const routeKm = computeRouteDistanceKm(waypoints);
    expect(routeKm).toBeGreaterThan(10);

    const calmMin = estimateSortieMinutes(routeKm, 54, 6, 0);
    const windyMin = estimateSortieMinutes(routeKm, 54, 6, 35);
    expect(windyMin).toBeGreaterThan(calmMin);
  });

  it('computes polygon centroid', () => {
    const centroid = computeCentroid([
      { lat: 16.0, lng: 80.0 },
      { lat: 16.0, lng: 82.0 },
      { lat: 18.0, lng: 82.0 },
      { lat: 18.0, lng: 80.0 },
    ]);
    expect(centroid.lat).toBeCloseTo(17.0);
    expect(centroid.lng).toBeCloseTo(81.0);
  });
});
