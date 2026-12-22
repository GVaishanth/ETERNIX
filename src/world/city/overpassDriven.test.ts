/*
 * Driven overpass. The Division 3 highway (row 15) runs over the cross street at node 4 on a deck. A car driven east
 * through the node must climb to the deck, cross it, and come down, through the real simulation with elevation on.
 */
import { describe, expect, it } from 'vitest';
import { VEHICLE_CONFIG } from '../../config/vehicleConfig';
import { FIXED_STEP_SECONDS } from '../../config/simulationConfig';
import { GameSimulation } from '../../engine/gameSimulation';
import { getWorldDefinition } from '../worlds';
import { roadElevationFor } from '../roadElevation';
import { CITY_DIVISION3_HIGHWAY_ROW, OVERPASS_DECK_METERS, OVERPASS_NODE, nodeX, nodeZ } from './cityLayout';

const CRUISE_MPS = 14;
const LOOK_METERS = 12;
const MAX_STEPS = 6000;

describe('driven overpass: the highway climbs onto the deck and comes down', () => {
  const world = getWorldDefinition('loop');
  if (!world.lanes) throw new Error('loop world has no lanes');
  const elevation = roadElevationFor(world.lanes);

  it('a car driven east across node 4 reaches the deck, crosses it, and comes down to the ground', () => {
    const sim = new GameSimulation(VEHICLE_CONFIG, { elevation });
    const z = nodeZ(CITY_DIVISION3_HIGHWAY_ROW);
    // The highway is flat up to node 3 and from node 5 on; the ramps lie between. The drive starts on the flat at node 2.
    const x0 = nodeX(OVERPASS_NODE - 2) + 10;
    const x1 = nodeX(OVERPASS_NODE + 2) + 10;
    const xDeck = nodeX(OVERPASS_NODE);
    sim.placeVehicle({ x: x0, y: 0, z }, Math.PI / 2);
    const heights: Array<{ x: number; y: number }> = [];
    let reached = false;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const st = sim.state;
      if (st.position.x >= x1) {
        reached = true;
        break;
      }
      const steer = Math.max(-1, Math.min(1, (Math.atan2(z - st.position.z, LOOK_METERS) - st.yaw + Math.PI / 2) * 2));
      sim.update(FIXED_STEP_SECONDS, {
        steer,
        throttle: st.speed < CRUISE_MPS ? 0.7 : 0,
        brake: st.speed > CRUISE_MPS + 3 ? 0.3 : 0,
        handbrake: 0,
      });
      heights.push({ x: sim.state.position.x, y: sim.state.position.y });
    }
    expect(reached).toBe(true);
    const onDeck = heights.filter((h) => Math.abs(h.x - xDeck) < 5);
    expect(onDeck.length).toBeGreaterThan(0);
    // On the crossing the car is on the deck, not on the ground under it.
    expect(Math.min(...onDeck.map((h) => h.y))).toBeGreaterThan(OVERPASS_DECK_METERS - 1.5);
    // Before the crossing the car is on the ground, and after it the car has come back down.
    const before = heights.filter((h) => h.x < nodeX(OVERPASS_NODE - 1));
    const after = heights.filter((h) => h.x > nodeX(OVERPASS_NODE + 1));
    expect(Math.max(...before.map((h) => Math.abs(h.y)))).toBeLessThan(1);
    expect(Math.max(...after.map((h) => Math.abs(h.y)))).toBeLessThan(1.5);
  });
});
