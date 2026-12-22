import { describe, expect, it } from 'vitest';
import { getWorldDefinition } from '../worlds';
import { roadElevationFor } from '../roadElevation';
import { CITY_HIGHWAY_ROW, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeX, nodeZ } from './cityLayout';

/*
 * Samples the surface lookup along the whole tunnel row (floor height 0) and along the mountain road above it. The
 * tunnel floor must win everywhere inside the bore, whatever the heading. The road above must keep its height.
 */
describe('surface lookup along the tunnel row', () => {
  const world = getWorldDefinition('loop');
  const elevation = roadElevationFor(world.lanes!);
  const HEADINGS = Array.from({ length: 24 }, (_, k) => (k * Math.PI) / 12);
  const x0 = nodeX(TUNNEL_FIRST_NODE) + 2;
  const x1 = nodeX(TUNNEL_LAST_NODE) - 2;
  const zTunnel = nodeZ(CITY_HIGHWAY_ROW);

  it('every sample in the bore reports the tunnel floor, not the ridge above it', () => {
    const mismatches: string[] = [];
    let samples = 0;
    for (let x = x0; x <= x1; x += 4) {
      for (const yaw of HEADINGS) {
        const h = elevation.surfaceAt(x, zTunnel, yaw, 0)?.heightMeters;
        samples += 1;
        if (h !== undefined && Math.abs(h) > 1) mismatches.push(`x=${x.toFixed(1)} yaw=${yaw.toFixed(2)} h=${h.toFixed(2)}`);
      }
    }
    expect(samples).toBeGreaterThan(100);
    expect(mismatches).toEqual([]);
  });

  it('a car on the mountain road above the bore keeps its height along the bore (interior nodes)', () => {
    // The portal nodes are flat ground, so the ridge only stands over the interior nodes.
    const zAbove = nodeZ(CITY_HIGHWAY_ROW - 1);
    const low: string[] = [];
    const ax0 = nodeX(TUNNEL_FIRST_NODE + 1) + 2;
    const ax1 = nodeX(TUNNEL_LAST_NODE - 1) - 2;
    for (let x = ax0; x <= ax1; x += 8) {
      for (const yaw of HEADINGS) {
        const h = elevation.surfaceAt(x, zAbove, yaw, 20.8)?.heightMeters;
        if (h !== undefined && h < 10) low.push(`x=${x.toFixed(1)} yaw=${yaw.toFixed(2)} h=${h.toFixed(2)}`);
      }
    }
    expect(low).toEqual([]);
  });
});
