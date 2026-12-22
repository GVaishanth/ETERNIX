/*
 * Driven tunnel test. A car is driven through the real GameSimulation with the road's heights (elevation on). Driving the
 * tunnel floor must keep it at the floor, and driving the mountain road above must keep it at its height. Neither may
 * swap levels at a junction. The drive is a simple pure-pursuit steer along a straight line, so it is a check on heights
 * and not on steering.
 */
import { describe, expect, it } from 'vitest';
import { VEHICLE_CONFIG } from '../../config/vehicleConfig';
import { FIXED_STEP_SECONDS } from '../../config/simulationConfig';
import { GameSimulation } from '../../engine/gameSimulation';
import { getWorldDefinition } from '../worlds';
import { roadElevationFor } from '../roadElevation';
import { CITY_HIGHWAY_ROW, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeX, nodeZ } from './cityLayout';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import type { InputState } from '../../core/types';

const CRUISE_MPS = 12;
const LOOK_METERS = 12;
/** The bore is 1200 m (node 6 at x 800 to node 12 at x 2000). At 12 m/s that is about 100 s of steps. */
const MAX_STEPS = 12000;

function driveEast(sim: GameSimulation, z: number, toX: number, maxSteps: number): { heights: number[]; xs: number[]; reached: boolean } {
  const heights: number[] = [];
  const xs: number[] = [];
  let reached = false;
  for (let step = 0; step < maxSteps; step += 1) {
    const st = sim.state;
    if (st.position.x >= toX) {
      reached = true;
      break;
    }
    // Heading east along the line: steer to hold the centre line, looking LOOK_METERS ahead.
    const lateral = z - st.position.z;
    const headingError = Math.atan2(lateral, LOOK_METERS) - st.yaw + Math.PI / 2;
    const steer = Math.max(-1, Math.min(1, headingError * 2));
    const input: InputState = {
      steer,
      throttle: st.speed < CRUISE_MPS ? 0.6 : 0,
      brake: st.speed > CRUISE_MPS + 2 ? 0.3 : 0,
      handbrake: 0,
    };
    sim.update(FIXED_STEP_SECONDS, input);
    heights.push(sim.state.position.y);
    xs.push(sim.state.position.x);
  }
  return { heights, xs, reached };
}

describe('driven tunnel: each level keeps its own height', () => {
  const world = getWorldDefinition('loop');
  if (!world.lanes) throw new Error('loop world has no lanes');
  const elevation = roadElevationFor(world.lanes);
  // The road boundary is passed, as in the game (see division3Seam.test.ts). Without it there is no road edge to test.

  it('a car driven along the tunnel floor stays on the floor through every crossing', () => {
    const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation });
    const z = nodeZ(CITY_HIGHWAY_ROW);
    const x0 = nodeX(TUNNEL_FIRST_NODE) + 6;
    const x1 = nodeX(TUNNEL_LAST_NODE) - 6;
    sim.placeVehicle({ x: x0, y: 0, z }, Math.PI / 2);
    const run = driveEast(sim, z, x1, MAX_STEPS);
    expect(run.reached).toBe(true);
    const worst = Math.max(...run.heights.map((h) => Math.abs(h)));
    expect(worst).toBeLessThan(1);
  });

  it('a car idling on the tunnel floor beside a crossing node, heading south, keeps the floor (no lift to the cross street)', () => {
    // Reproduced without the level guard: the car jumps to the 12 m cross street pad at node 7 within one step. The pose
    // is x 988 (12 m short of node 7), heading south (yaw pi), on the floor.
    const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation });
    sim.placeVehicle({ x: 988, y: 0, z: nodeZ(CITY_HIGHWAY_ROW) }, Math.PI);
    const heights: number[] = [];
    for (let step = 0; step < 300; step += 1) {
      sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
      heights.push(sim.state.position.y);
    }
    expect(Math.max(...heights.map((h) => Math.abs(h)))).toBeLessThan(1);
  });

  it('the tunnel walls are solid: a car steered hard into either wall stays inside the road edge and on the floor', () => {
    const z = nodeZ(CITY_HIGHWAY_ROW);
    for (const steer of [1, -1]) {
      const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation });
      sim.placeVehicle({ x: nodeX(8) + 20, y: 0, z }, Math.PI / 2);
      let worstLateral = 0;
      let worstHeight = 0;
      for (let step = 0; step < 360; step += 1) {
        const st = sim.state;
        sim.update(FIXED_STEP_SECONDS, { steer, throttle: st.speed < 10 ? 0.5 : 0, brake: 0, handbrake: 0 });
        worstLateral = Math.max(worstLateral, Math.abs(sim.state.position.z - z));
        worstHeight = Math.max(worstHeight, Math.abs(sim.state.position.y));
      }
      // The wall is the road's drivable edge. The car may touch it, and it must not pass it.
      expect(worstLateral).toBeLessThan(HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + 0.5);
      expect(worstHeight).toBeLessThan(1);
    }
  });

  it('a car on the floor well beyond the wall (more than the level reach out) is pushed back to the road, not lifted to the cross street', () => {
    // 16 m off the centre line is beyond the road edge by about 6 m. The level search does not reach the road from there, so
    // the boundary falls back to every surface, and the cross street's ridge pad (12 m up) stands nearest. The wall must
    // push the car back to the floor road instead.
    const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation });
    const z = nodeZ(CITY_HIGHWAY_ROW);
    sim.placeVehicle({ x: nodeX(7), y: 0, z: z + 16 }, Math.PI / 2);
    const heights: number[] = [];
    for (let step = 0; step < 120; step += 1) {
      sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
      heights.push(sim.state.position.y);
    }
    expect(Math.max(...heights.map((h) => Math.abs(h)))).toBeLessThan(1);
    expect(Math.abs(sim.state.position.z - z)).toBeLessThan(HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + 0.5);
  });

  it('a car driven along the mountain road above the bore stays at its height across the interior junctions', () => {
    const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation });
    const z = nodeZ(CITY_HIGHWAY_ROW - 1);
    const x0 = nodeX(TUNNEL_FIRST_NODE + 1) + 6;
    const x1 = nodeX(TUNNEL_LAST_NODE - 1) - 6;
    sim.placeVehicle({ x: x0, y: 20.8, z }, Math.PI / 2);
    const run = driveEast(sim, z, x1, MAX_STEPS);
    expect(run.reached).toBe(true);
    const lowest = Math.min(...run.heights);
    expect(lowest).toBeGreaterThan(10);
  });

  it('a car steered hard off the mountain road edge is held by the boundary at road height, and never drops to the terrain (y 0)', () => {
    // Off the road above the bore, the land is the mountain's slope, not a surface at y 0. A car that leaves the road must
    // meet the boundary and stay at the road's height. Steered either way, it must stay within the road edge and up.
    const z = nodeZ(CITY_HIGHWAY_ROW - 1);
    for (const steer of [1, -1]) {
      const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation });
      sim.placeVehicle({ x: nodeX(TUNNEL_FIRST_NODE + 1) + 6, y: 20.8, z }, Math.PI / 2);
      let worstLateral = 0;
      let lowest = Infinity;
      for (let step = 0; step < 360; step += 1) {
        const st = sim.state;
        sim.update(FIXED_STEP_SECONDS, { steer, throttle: st.speed < 10 ? 0.5 : 0, brake: 0, handbrake: 0 });
        worstLateral = Math.max(worstLateral, Math.abs(sim.state.position.z - z));
        lowest = Math.min(lowest, sim.state.position.y);
      }
      expect(worstLateral, `steer ${steer}`).toBeLessThan(HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + 0.5);
      expect(lowest, `steer ${steer}`).toBeGreaterThan(10);
    }
  });
});
