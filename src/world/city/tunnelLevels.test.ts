import { describe, expect, it } from 'vitest';
import { getWorldDefinition } from '../worlds';
import { roadElevationFor } from '../roadElevation';
import { hillsideGroundFor } from '../hillsideGround';
import { buildLoopCityNetwork } from './cityNetwork';
import { CITY_HIGHWAY_ROW, TUNNEL_DECK_CLEARANCE_METERS, nodeX, nodeZ } from './cityLayout';

/*
 * The tunnel (row 6) and the roads above it are separate levels. The tunnel floor is at 0. The mountain road (the deck, on
 * row 6 from node 7 to node 11) stands at its own height above the bore, and the streets on rows 5 and 7 are on the
 * mountain. A car in the tunnel must stay on the tunnel floor when it turns in a tunnel node, and a car on the deck or on
 * the road above must stay at its height.
 */
describe('tunnel and the road above it are separate levels', () => {
  const world = getWorldDefinition('loop');
  const elevation = roadElevationFor(world.lanes!);
  const TURNS = Array.from({ length: 36 }, (_, k) => (k * Math.PI) / 18);

  it('a car in the tunnel never picks up the cross street height at a tunnel node, whichever way it is turned', () => {
    for (const x of [1000, 1200, 1400]) {
      for (const yaw of TURNS) {
        const h = elevation.surfaceAt(x, 800, yaw, 0)?.heightMeters;
        // Null (keeps its height) or the tunnel floor. Never the ridge (12 or 24 m) above it.
        if (h !== undefined) expect(Math.abs(h)).toBeLessThan(1);
      }
    }
  });

  it('a car on the floor under the deck stays on the floor (hint 0), and a car on the deck stays on the deck (hint at its height)', () => {
    for (const x of [1200, 1400, 1600]) {
      const floor = elevation.surfaceAt(x, 800, Math.PI / 2, 0)?.heightMeters;
      expect(floor, `floor at x=${x}`).toBeDefined();
      expect(Math.abs(floor ?? NaN), `floor at x=${x}`).toBeLessThan(1);
      const deck = elevation.surfaceAt(x, 800, Math.PI / 2, TUNNEL_DECK_CLEARANCE_METERS)?.heightMeters;
      expect(deck, `deck at x=${x}`).toBeDefined();
      expect(deck ?? NaN, `deck at x=${x}`).toBeGreaterThan(TUNNEL_DECK_CLEARANCE_METERS - 1);
    }
  });

  it('a car on the road above the tunnel never drops to the tunnel floor, whichever way it is turned', () => {
    for (const x of [1300, 1500]) {
      for (const yaw of TURNS) {
        const h = elevation.surfaceAt(x, 598, yaw, 20.8)?.heightMeters;
        if (h !== undefined) expect(h).toBeGreaterThan(10);
      }
    }
  });

  it('the road above the bore is on the mountain, not in it: at each interior node its surface is at or above the ground beneath', () => {
    const ground = hillsideGroundFor(buildLoopCityNetwork());
    const z = nodeZ(CITY_HIGHWAY_ROW - 1);
    for (let i = 7; i <= 11; i += 1) {
      for (const x of [nodeX(i) + 50, nodeX(i) + 150]) {
        const road = elevation.surfaceAt(x, z, Math.PI / 2)?.heightMeters;
        expect(road, `road above at x=${x}`).toBeDefined();
        expect((road ?? 0) - ground.heightAt(x, z), `road above at x=${x}`).toBeGreaterThanOrEqual(-0.2);
      }
    }
  });
});
