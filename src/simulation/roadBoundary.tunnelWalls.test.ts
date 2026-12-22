import { describe, expect, it } from 'vitest';
import { getWorldDefinition } from '../world/worlds';
import { signedDistance } from './roadBoundary';
import { CITY_HIGHWAY_ROW, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeX, nodeZ } from '../world/city/cityLayout';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS } from '../config/roadConfig';

/*
 * Tunnel walls. On the floor, inside the bore, a point beyond the road's edge is outside the drivable region by its
 * distance from the edge. The wall is level-specific: the cross street's ridge pad above the bore is not walled.
 */
describe('tunnel walls on the floor', () => {
  const world = getWorldDefinition('loop');
  const boundary = world.boundary;
  if (!boundary) throw new Error('loop world has no boundary');
  const zc = nodeZ(CITY_HIGHWAY_ROW);
  const x = (nodeX(TUNNEL_FIRST_NODE) + nodeX(TUNNEL_LAST_NODE)) / 2 - 100;
  // The tunnel is on the highway row, so its walls stand at the highway's boundary.
  const edge = HIGHWAY_BOUNDARY_HALF_WIDTH_METERS;

  it('the walls are built for every underground street and pad of the bore', () => {
    expect(boundary.walls?.length ?? 0).toBeGreaterThanOrEqual(TUNNEL_LAST_NODE - TUNNEL_FIRST_NODE);
  });

  it('on the floor, beyond the edge is outside by the distance from the edge, and inside the edge is inside', () => {
    expect(signedDistance(boundary, x, zc + edge + 3, 0).distance).toBeCloseTo(3, 1);
    expect(signedDistance(boundary, x, zc + edge - 1, 0).distance).toBeLessThan(0);
  });

  it('no wall piece applies at the ridge level, where the cross street is', () => {
    // A car at 24 m is not in any wall's level, so the walls never stand between it and the cross street above the bore.
    const walls = boundary.walls ?? [];
    expect(walls.length).toBeGreaterThan(0);
    expect(walls.every((wall) => Math.abs(24 - wall.floorY) > 1)).toBe(true);
  });

  it('the wall works in the image one period away, so the tunnel is walled across the seam', () => {
    const period = boundary.periodMeters ?? 0;
    expect(period).toBeGreaterThan(0);
    const here = signedDistance(boundary, x, zc + edge + 3, 0).distance;
    const there = signedDistance(boundary, x + period, zc + edge + 3, 0).distance;
    expect(there).toBeCloseTo(here, 3);
  });
});
