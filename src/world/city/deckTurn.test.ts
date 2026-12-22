/*
 * Turning on the mountain road above the tunnel. A car on the deck (height about 20 m) steered hard, at two speeds and in
 * both directions, must stay on the deck. It was read as the tunnel floor (0 m) when it turned past the aligned cone,
 * which put it in the tunnel with no recovery.
 */
import { describe, expect, it } from 'vitest';
import { VEHICLE_CONFIG } from '../../config/vehicleConfig';
import { FIXED_STEP_SECONDS } from '../../config/simulationConfig';
import { GameSimulation } from '../../engine/gameSimulation';
import { getWorldDefinition } from '../worlds';
import { roadElevationFor } from '../roadElevation';

const world = getWorldDefinition('loop');
if (!world.lanes) throw new Error('loop world has no lanes');
const elevation = roadElevationFor(world.lanes);

describe('turning on the deck keeps the car on the deck', () => {
  for (const steer of [1, -1]) {
    for (const cruise of [4, 10]) {
      it(`steer ${steer}, cruise ${cruise} m/s: the car stays at deck height through 900 steps of hard steering`, () => {
        const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation, recoveryLanes: world.lanes?.lanes ?? null });
        sim.placeVehicle({ x: 1040, y: 20, z: 800 }, Math.PI / 2);
        let lowest = Infinity;
        for (let step = 0; step < 900; step += 1) {
          const speed = sim.state.speed;
          sim.update(FIXED_STEP_SECONDS, { steer, throttle: speed < cruise ? 0.6 : 0.1, brake: 0, handbrake: 0 });
          lowest = Math.min(lowest, sim.state.position.y);
        }
        expect(lowest).toBeGreaterThan(15);
        expect(sim.recoveryCount).toBe(0);
      }, 60000);
    }
  }
});
