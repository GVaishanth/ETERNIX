/*
 * The car is indoors on an underground road (the tunnel floor and its pads). Rain is not drawn or played there. The deck
 * above the tunnel and the open highway are outdoors.
 */
import { describe, expect, it } from 'vitest';
import { VEHICLE_CONFIG } from '../config/vehicleConfig';
import { FIXED_STEP_SECONDS } from '../config/simulationConfig';
import { GameSimulation } from './gameSimulation';
import { getWorldDefinition } from '../world/worlds';
import { roadElevationFor } from '../world/roadElevation';
import { CITY_HIGHWAY_ROW, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeX, nodeZ } from '../world/city/cityLayout';

const world = getWorldDefinition('loop');
if (!world.lanes || !world.network) throw new Error('loop world has no lanes or network');
const elevation = roadElevationFor(world.lanes);
const underground = new Set(world.network.segments.filter((segment) => segment.underground).map((segment) => segment.id));

function simAt(x: number, y: number, z: number): GameSimulation {
  const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation, undergroundSegmentIds: underground });
  sim.placeVehicle({ x, y, z }, Math.PI / 2);
  // One idle step so the car's road segment is read from the boundary.
  sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
  return sim;
}

describe('indoors: rain is off on the underground road only', () => {
  const z = nodeZ(CITY_HIGHWAY_ROW);
  const tunnelX = (nodeX(TUNNEL_FIRST_NODE) + nodeX(TUNNEL_LAST_NODE)) / 2;

  it('is indoors on the tunnel floor', () => {
    expect(simAt(tunnelX, 0, z).inUnderground).toBe(true);
  });

  it('is outdoors on the deck above the tunnel', () => {
    expect(simAt(nodeX(TUNNEL_FIRST_NODE + 1) + 100, 20, z).inUnderground).toBe(false);
  });

  it('is outdoors on the open highway, outside the tunnel', () => {
    expect(simAt(nodeX(TUNNEL_FIRST_NODE) - 400, 0, z).inUnderground).toBe(false);
  });

  it('is outdoors when no underground set is given', () => {
    const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation });
    sim.placeVehicle({ x: tunnelX, y: 0, z }, Math.PI / 2);
    sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
    expect(sim.inUnderground).toBe(false);
  });
});
