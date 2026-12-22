import { describe, expect, it } from 'vitest';
import { buildCityNetwork } from './cityNetwork';
import { buildRoadBoundary, signedDistance } from '../../simulation/roadBoundary';
import { nodeX, nodeZ, nodeHeightMeters, CITY_HIGHWAY_ROW, TUNNEL_LAST_NODE } from './cityLayout';
import {
  LAUNCH_FLIGHT_ZONE_METERS,
  LAUNCH_LIP_GRADE,
  LAUNCH_LIP_ID,
  LAUNCH_LIP_LENGTH_METERS,
  LAUNCH_LIP_NODE,
  LAUNCH_LIP_PITCH_RADIANS,
  LAUNCH_LIP_EAST_ID,
  LAUNCH_LIP_EAST_NODE,
  isEastLaunchLipStreet,
  isLaunchLipStreet,
  launchLipHeightMeters,
} from './launchLip';
import { NETWORK_PROFILE } from '../roadBuilders';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { roadElevationFor } from '../roadElevation';
import { hillsideGroundFor, inLaunchCut, GROUND_CLEARANCE_METERS, LAUNCH_CUT_HALF_WIDTH_METERS } from '../hillsideGround';
import { TUNNEL_FLOOR_METERS } from './cityLayout';
import { createVehicleState } from '../../simulation/vehicle';
import { flyUntilLanding } from '../../simulation/airborne';
import { groundUnder, takeOff } from '../../simulation/playerFlight';
import { VEHICLE_CONFIG } from '../../config/vehicleConfig';

// The lip's far end, from the lip's constants: the deck pad's west edge less the lip's length, at the lip's height there.
const LIP_START_X = nodeX(LAUNCH_LIP_NODE) - NETWORK_PROFILE.boundaryHalfWidthMeters;
const LIP_END_POSE = {
  x: LIP_START_X - LAUNCH_LIP_LENGTH_METERS,
  y: launchLipHeightMeters(nodeHeightMeters(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW), LAUNCH_LIP_LENGTH_METERS),
  z: nodeZ(CITY_HIGHWAY_ROW),
};
const LIP_GRADE_FOR_TEST = LAUNCH_LIP_GRADE;

describe('launch lip', () => {
  it('is only on the deck pad one node in from the west portal', () => {
    expect(isLaunchLipStreet(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW)).toBe(true);
    expect(isLaunchLipStreet(LAUNCH_LIP_NODE + 1, CITY_HIGHWAY_ROW)).toBe(false);
    expect(isLaunchLipStreet(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW - 1)).toBe(false);
  });

  it('rises at the launch pitch from the deck height', () => {
    const base = nodeHeightMeters(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW);
    const far = launchLipHeightMeters(base, LAUNCH_LIP_LENGTH_METERS);
    expect(launchLipHeightMeters(base, 0)).toBe(base);
    expect(far - base).toBeCloseTo(LAUNCH_LIP_LENGTH_METERS * Math.tan(LAUNCH_LIP_PITCH_RADIANS), 9);
  });

  it('is a spur of the network, joined to the deck pad on its west port and ending at the lip', () => {
    const network = buildCityNetwork();
    const lip = network.segments.find((segment) => segment.id === LAUNCH_LIP_ID);
    expect(lip).toBeDefined();
    const start = lip!.ports.find((port) => port.id === 'start')!;
    const end = lip!.ports.find((port) => port.id === 'end')!;
    expect(start.position.x).toBeCloseTo(nodeX(LAUNCH_LIP_NODE) - NETWORK_PROFILE.boundaryHalfWidthMeters, 6);
    expect(Math.abs(start.position.x - end.position.x)).toBeCloseTo(LAUNCH_LIP_LENGTH_METERS, 6);
    expect(start.position.z).toBeCloseTo(nodeZ(CITY_HIGHWAY_ROW), 6);
    const joined = network.connections.some((c) => c.id === `C-${LAUNCH_LIP_ID}-start`);
    expect(joined).toBe(true);
  });

  it('lets a car pass the lip end into the flight zone, and not beyond it', () => {
    const network = buildCityNetwork();
    const boundary = buildRoadBoundary(network);
    const base = nodeHeightMeters(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW);
    const lipEnd = nodeX(LAUNCH_LIP_NODE) - NETWORK_PROFILE.boundaryHalfWidthMeters - LAUNCH_LIP_LENGTH_METERS;
    const z = nodeZ(CITY_HIGHWAY_ROW);
    const inside = signedDistance(boundary, lipEnd - LAUNCH_FLIGHT_ZONE_METERS / 2, z, base + 1);
    // Past the zone's far end the car is still over the tunnel road, which is drivable in plan. Thirty metres to the
    // side, nothing else is drivable, so that point is outside.
    const outside = signedDistance(boundary, lipEnd - LAUNCH_FLIGHT_ZONE_METERS - 20, z + 30, base + 1);
    expect(inside.distance).toBeLessThan(0);
    expect(outside.distance).toBeGreaterThan(0);
  });

  it('keeps a car that turns from the deck onto the lip at lip height, not on the tunnel floor beneath', () => {
    // Regression: the lip was missing from the height graph, so a car at deck height turning into it read the tunnel floor
    // (0 m) under the arch and was dropped there. The height graph now includes the spur.
    const elevation = roadElevationFor(buildLaneGraph(buildCityNetwork(), { includeSpurs: true }));
    const yaw = -Math.PI / 2;
    const deck = nodeHeightMeters(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW);
    // x 993 is still on the flat deck pad (its edge is at 989.8); the lip begins at 989.8 and climbs from there.
    const pad = elevation.surfaceAt(993, nodeZ(CITY_HIGHWAY_ROW), yaw, deck);
    expect(pad?.heightMeters).toBeCloseTo(deck, 3);
    for (const x of [985, 980]) {
      const surface = elevation.surfaceAt(x, nodeZ(CITY_HIGHWAY_ROW), yaw, deck);
      expect(surface, `x ${x}`).not.toBeNull();
      expect(surface!.heightMeters, `x ${x}`).toBeGreaterThan(deck - 0.5);
      expect(surface!.grade, `x ${x}`).toBeCloseTo(LAUNCH_LIP_GRADE, 3);
    }
  });

  it('cuts the rock over the arch from the west portal to the lip, and only there', () => {
    const terrain = hillsideGroundFor(buildCityNetwork());
    const z = nodeZ(CITY_HIGHWAY_ROW);
    expect(inLaunchCut(900, z)).toBe(true);
    expect(inLaunchCut(805, z)).toBe(true);
    // Beyond the lip's far end (x < LIP_END_POSE.x) the cut is open to the floor. Under the lip, the embankment carries it.
    expect(terrain.heightAt(LIP_END_POSE.x - 20, z)).toBeCloseTo(TUNNEL_FLOOR_METERS - GROUND_CLEARANCE_METERS, 9);
    expect(terrain.heightAt(900, z)).toBeCloseTo(launchLipHeightMeters(nodeHeightMeters(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW), LIP_START_X - 900) - GROUND_CLEARANCE_METERS, 6);
    // Beyond the cut's wall, the rock is still there (the mountain's natural height, well above the floor).
    expect(inLaunchCut(900, z + LAUNCH_CUT_HALF_WIDTH_METERS + 5)).toBe(false);
    expect(terrain.heightAt(900, z + LAUNCH_CUT_HALF_WIDTH_METERS + 5)).toBeGreaterThan(5);
    // East of the lip's start the rock is kept (the deck's pad and the deck itself).
    expect(inLaunchCut(995, z)).toBe(false);
  });

  it('lands a top-speed flight on the highway past the portal, with the real terrain under it', () => {
    const terrain = hillsideGroundFor(buildCityNetwork());
    // The car's real top speed (maxForwardSpeedMps), not the 300 km/h spec envelope.
    const car = { ...createVehicleState(LIP_END_POSE, -Math.PI / 2), speed: VEHICLE_CONFIG.maxForwardSpeedMps, lateralSpeed: 0 };
    const flight = takeOff(car, LIP_GRADE_FOR_TEST, VEHICLE_CONFIG.airDragPerMeter);
    const groundAt = (x: number, z: number) => groundUnder(0, terrain.heightAt(x, z));
    const result = flyUntilLanding(flight.state, flight.dragPerMeter, groundAt, () => null, 30);
    expect(result.landed).toBe(true);
    expect(result.state.x).toBeLessThan(800);
  });

  it('lands a slow flight in the open cut, on the tunnel road, not on the rock', () => {
    const terrain = hillsideGroundFor(buildCityNetwork());
    // 16 m/s (58 km/h): with the 138 m lip this slow flight comes down in the cut, not past the portal. (At 30 m/s it clears the arch and lands past it.)
    const car = { ...createVehicleState(LIP_END_POSE, -Math.PI / 2), speed: 16, lateralSpeed: 0 };
    const flight = takeOff(car, LIP_GRADE_FOR_TEST, VEHICLE_CONFIG.airDragPerMeter);
    const groundAt = (x: number, z: number) => groundUnder(0, terrain.heightAt(x, z));
    const result = flyUntilLanding(flight.state, flight.dragPerMeter, groundAt, () => null, 30);
    expect(result.landed).toBe(true);
    expect(result.state.x).toBeLessThan(LIP_END_POSE.x);
    expect(result.state.x).toBeGreaterThan(800);
  });
});


// The east lip, the mirror of the west: from the deck pad's east edge, out over the east portal.
const EAST_LIP_START_X = nodeX(LAUNCH_LIP_EAST_NODE) + NETWORK_PROFILE.boundaryHalfWidthMeters;
const EAST_LIP_END_X = EAST_LIP_START_X + LAUNCH_LIP_LENGTH_METERS;

describe('east launch lip (the mirror at the east portal)', () => {
  it('is only on the deck pad one node in from the east portal', () => {
    expect(LAUNCH_LIP_EAST_NODE).toBe(TUNNEL_LAST_NODE - 1);
    expect(isEastLaunchLipStreet(LAUNCH_LIP_EAST_NODE, CITY_HIGHWAY_ROW)).toBe(true);
    expect(isEastLaunchLipStreet(LAUNCH_LIP_EAST_NODE - 1, CITY_HIGHWAY_ROW)).toBe(false);
    expect(isEastLaunchLipStreet(LAUNCH_LIP_EAST_NODE, CITY_HIGHWAY_ROW - 1)).toBe(false);
  });

  it('springs from the same deck height as the west lip, so the two are mirror images', () => {
    expect(nodeHeightMeters(LAUNCH_LIP_EAST_NODE, CITY_HIGHWAY_ROW)).toBeCloseTo(nodeHeightMeters(LAUNCH_LIP_NODE, CITY_HIGHWAY_ROW), 9);
  });

  it('is a spur of the network, joined to the deck pad on its east port and running east to the lip end', () => {
    const network = buildCityNetwork();
    const lip = network.segments.find((segment) => segment.id === LAUNCH_LIP_EAST_ID);
    expect(lip).toBeDefined();
    const start = lip!.ports.find((port) => port.id === 'start')!;
    const end = lip!.ports.find((port) => port.id === 'end')!;
    expect(start.position.x).toBeCloseTo(EAST_LIP_START_X, 6);
    expect(end.position.x).toBeCloseTo(EAST_LIP_END_X, 6);
    expect(start.position.z).toBeCloseTo(nodeZ(CITY_HIGHWAY_ROW), 6);
    expect(network.connections.some((c) => c.id === `C-${LAUNCH_LIP_EAST_ID}-start` && c.a.portId === 'east')).toBe(true);
  });

  it('lets a car pass the east lip end into the flight zone, and not beyond it', () => {
    const boundary = buildRoadBoundary(buildCityNetwork());
    const base = nodeHeightMeters(LAUNCH_LIP_EAST_NODE, CITY_HIGHWAY_ROW);
    const z = nodeZ(CITY_HIGHWAY_ROW);
    const inside = signedDistance(boundary, EAST_LIP_END_X + LAUNCH_FLIGHT_ZONE_METERS / 2, z, base + 1);
    const outside = signedDistance(boundary, EAST_LIP_END_X + LAUNCH_FLIGHT_ZONE_METERS + 20, z + 30, base + 1);
    expect(inside.distance).toBeLessThan(0);
    expect(outside.distance).toBeGreaterThan(0);
  });

  it('cuts the rock over the east arch from the lip to the east portal, and only there', () => {
    const terrain = hillsideGroundFor(buildCityNetwork());
    const z = nodeZ(CITY_HIGHWAY_ROW);
    expect(inLaunchCut(1990, z)).toBe(true);
    expect(inLaunchCut(1915, z)).toBe(true);
    // Beyond the lip's far end the cut is open to the floor; under the lip, the embankment carries it.
    expect(terrain.heightAt(EAST_LIP_END_X + 20, z)).toBeCloseTo(TUNNEL_FLOOR_METERS - GROUND_CLEARANCE_METERS, 9);
    const base = nodeHeightMeters(LAUNCH_LIP_EAST_NODE, CITY_HIGHWAY_ROW);
    expect(terrain.heightAt(1900, z)).toBeCloseTo(launchLipHeightMeters(base, 1900 - EAST_LIP_START_X) - GROUND_CLEARANCE_METERS, 6);
    expect(inLaunchCut(1900, z + LAUNCH_CUT_HALF_WIDTH_METERS + 5)).toBe(false);
    // The deck's east pad, and the deck itself, keep their rock.
    expect(inLaunchCut(1500, z)).toBe(false);
    expect(inLaunchCut(1805, z)).toBe(false);
  });
});
