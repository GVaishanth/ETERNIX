import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS, NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import { CITY_DIVISION3_HIGHWAY_ROW, highwayNodeHeightMeters, nodeX, nodeZ, SERVICE_EAST_NODE, SERVICE_WEST_NODE, serviceRoadZ } from './cityLayout';
import type { RailCrossingLayout } from '../../simulation/railCrossing';

/*
 * Division 3 roadside features on the highway row (CITY_DIVISION3_HIGHWAY_ROW): a fuel stop, a toll gate, a level
 * crossing, and a service road. The toll gate is also a race checkpoint (routeLayouts.ts), and its gate sits at the
 * same place as the checkpoint's street anchor. The service road is a real, drivable road: its segments are built by
 * cityNetwork.ts. This file only reserves its footprint, so no tree or building grows beside it.
 *
 * Every feature is placed in the countryside cells on the highway row. Each one reserves its footprint, so trees and
 * buildings keep clear of it (cityScenery.ts). The pond is on the other side of the highway.
 */

export type RoadsideFeatureId = 'fuel-stop' | 'toll-gate' | 'level-crossing' | 'service-road';

/** One visual part of a roadside feature. Positions are the part's base centre, in metres. */
export type RoadsidePart =
  | {
      featureId: RoadsideFeatureId;
      shape: 'box';
      x: number;
      z: number;
      baseY: number;
      sx: number;
      sy: number;
      sz: number;
      colour: number;
    }
  | {
      featureId: RoadsideFeatureId;
      shape: 'cylinder';
      x: number;
      z: number;
      baseY: number;
      radius: number;
      height: number;
      colour: number;
    };

/** A rectangle on the ground, in the same x and z as the scenery footprints. */
export interface RoadsideFootprint {
  featureId: RoadsideFeatureId;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** The highway's centreline z, and the edge of its boundary (carriageway plus shoulder). The highway is wider than a city street. */
const HIGHWAY_Z = nodeZ(CITY_DIVISION3_HIGHWAY_ROW);
const EDGE_M = HIGHWAY_BOUNDARY_HALF_WIDTH_METERS;

/**
 * Toll gate: on the highway street H-14-15, at the Highway Run's first checkpoint. The checkpoint is street 2 of the
 * route, at s 90 m along the lane, and the lane starts at the edge of node 14's highway pad (13.8 m past the node). So the
 * gate is at nodeX(14) + 13.8 + 90 (career-highway-run-race).
 */
export const TOLL_GATE_I = 14;
export const TOLL_GATE_X: number = nodeX(TOLL_GATE_I) + HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + 90;

/** Fuel stop: on the far side of the highway from the pond, on street H-13-15 (inside the Highway Run route). */
export const FUEL_STOP_I = 13;
const FUEL_CENTRE_X: number = nodeX(FUEL_STOP_I) + 100;

/** Level crossing: on street H-17-15, 100 m past node 17. No checkpoint sits on this street. */
export const LEVEL_CROSSING_I = 17;
export const LEVEL_CROSSING_X: number = nodeX(LEVEL_CROSSING_I) + 100;
/**
 * Fuel forecourt: a drivable dead-end spur that leaves the highway centreline at the fuel stop and runs north, beside the
 * carriageway, to the pumps. It is a network segment (cityNetwork.ts), not connected to any junction, so it has no lanes:
 * traffic and police never route onto it, and the player drives onto it from the highway (the road boundary).
 */
const FORECOURT_LENGTH_M = EDGE_M + 28;

export interface FuelForecourtLayout {
  /** The spur's start, on the highway's centreline, at the fuel stop. */
  x: number;
  z: number;
  /** The spur runs north (+z) from its start. */
  lengthMeters: number;
  /** Half the spur's width: the city street boundary, so the forecourt is a city road's width. */
  halfWidthMeters: number;
  /** Height of the highway at the stop: the forecourt is flat at this height. */
  heightMeters: number;
}

/** The fuel forecourt's geometry, for the network (cityNetwork.ts). */
export function fuelForecourtLayout(): FuelForecourtLayout {
  const heightMeters = (highwayNodeHeightMeters(FUEL_STOP_I, CITY_DIVISION3_HIGHWAY_ROW) + highwayNodeHeightMeters(FUEL_STOP_I + 1, CITY_DIVISION3_HIGHWAY_ROW)) / 2;
  return { x: FUEL_CENTRE_X, z: HIGHWAY_Z, lengthMeters: FORECOURT_LENGTH_M, halfWidthMeters: NETWORK_BOUNDARY_HALF_WIDTH_METERS, heightMeters };
}

/** Half the length of the track across the highway, in z. */
const TRACK_HALF_LENGTH_M = 70;

/** The level crossing's geometry, for the schedule (simulation/railCrossing.ts) and the animated rig. */
export function levelCrossingLayout(): RailCrossingLayout {
  return {
    x: LEVEL_CROSSING_X,
    z: HIGHWAY_Z,
    roadHalfWidthMeters: EDGE_M,
    trackHalfLengthMeters: TRACK_HALF_LENGTH_M,
    armOffsetMeters: 8,
  };
}

/**
 * Service road footprint: the strip between the north-south streets at SERVICE_WEST_NODE and SERVICE_EAST_NODE, south
 * of the highway. The road itself is in the network (cityNetwork.ts); this is only its clearance.
 */
const SERVICE_X0: number = nodeX(SERVICE_WEST_NODE);
const SERVICE_X1: number = nodeX(SERVICE_EAST_NODE);
const SERVICE_CENTRE_Z = serviceRoadZ();
/** The service road is a city street: its half-width is the city boundary. */
const SERVICE_HALF_WIDTH_M = NETWORK_BOUNDARY_HALF_WIDTH_METERS;

const COLOUR = {
  canopy: 0xc0392b,
  pump: 0x3b6ea5,
  steel: 0x8e959b,
  shop: 0xd9cdb6,
  shopRoof: 0x2e3a46,
  apron: 0x55575a,
  sign: 0xf2c12e,
  barrierRed: 0xc62828,
  barrierWhite: 0xf5f5f5,
  rail: 0x6f7378,
  ballast: 0x8a8580,
  sleeper: 0x5b4636,
  lightRed: 0xd32f2f,
  asphalt: 0x3a3d40,
  edgeLine: 0xe8e8e8,
} as const;

function box(
  featureId: RoadsideFeatureId,
  x: number,
  z: number,
  baseY: number,
  sx: number,
  sy: number,
  sz: number,
  colour: number,
): RoadsidePart {
  return { featureId, shape: 'box', x, z, baseY, sx, sy, sz, colour };
}

function post(featureId: RoadsideFeatureId, x: number, z: number, baseY: number, radius: number, height: number, colour: number): RoadsidePart {
  return { featureId, shape: 'cylinder', x, z, baseY, radius, height, colour };
}

/**
 * The fuel stop: the forecourt's apron (the spur's surface), a canopy on four posts over the driveway, two pumps beside
 * it, a shop on the grass, and a price sign. The pumps and posts stand outside the forecourt's width, so the driveway is clear.
 */
function fuelStopParts(): RoadsidePart[] {
  const id = 'fuel-stop' as const;
  const c = FUEL_CENTRE_X;
  const z = HIGHWAY_Z;
  const forecourt = fuelForecourtLayout();
  const half = forecourt.halfWidthMeters;
  // The apron runs from the carriageway's edge to the end of the forecourt; the carriageway itself is the highway.
  const apronFrom = z + EDGE_M;
  const apronLength = forecourt.lengthMeters - EDGE_M;
  const apronMid = apronFrom + apronLength / 2;
  const parts: RoadsidePart[] = [];
  parts.push(box(id, c, apronMid, 0, 2 * half, 0.06, apronLength, COLOUR.apron));
  // Canopy, on four posts, over the driveway's far end.
  const canopyZ = z + forecourt.lengthMeters - 10;
  parts.push(box(id, c, canopyZ, 5.8, 34, 0.7, 11, COLOUR.canopy));
  for (const dx of [-14, 14]) {
    for (const dz of [-4.5, 4.5]) parts.push(post(id, c + dx, canopyZ + dz, 0, 0.35, 5.8, COLOUR.steel));
  }
  // Pumps, beside the driveway, under the canopy.
  for (const dx of [-12.5, 12.5]) parts.push(box(id, c + dx, canopyZ, 0, 0.8, 1.4, 0.7, COLOUR.pump));
  // Shop on the grass beside the forecourt, set back.
  parts.push(box(id, c - 26, z + 30, 0, 14, 4.2, 9, COLOUR.shop));
  parts.push(box(id, c - 26, z + 30, 4.2, 15, 0.3, 10, COLOUR.shopRoof));
  // Price sign on a pole beside the forecourt.
  parts.push(post(id, c + 20, z + 30, 0, 0.12, 7, COLOUR.steel));
  parts.push(box(id, c + 20, z + 30, 5, 0.3, 2, 3, COLOUR.sign));
  return parts;
}

/** The toll gate: a barrier arm across both carriageways on two posts, and a booth on the pond side. */
function tollGateParts(): RoadsidePart[] {
  const id = 'toll-gate' as const;
  const x = TOLL_GATE_X;
  const halfSpan = EDGE_M + 0.8;
  const parts: RoadsidePart[] = [];
  for (const sign of [-1, 1]) parts.push(post(id, x, HIGHWAY_Z + sign * halfSpan, 0, 0.15, 1.5, COLOUR.steel));
  // The arm is two halves: red on one side of the centre, white on the other.
  parts.push(box(id, x, HIGHWAY_Z - halfSpan / 2, 1.1, 0.22, 0.22, halfSpan, COLOUR.barrierRed));
  parts.push(box(id, x, HIGHWAY_Z + halfSpan / 2, 1.1, 0.22, 0.22, halfSpan, COLOUR.barrierWhite));
  // Booth, on the pond side and clear of the carriageway.
  const boothZ = HIGHWAY_Z - (EDGE_M + 6);
  parts.push(box(id, x + 9, boothZ, 0, 2.6, 2.8, 2.4, COLOUR.shop));
  parts.push(box(id, x + 9, boothZ, 2.8, 3, 0.3, 2.8, COLOUR.shopRoof));
  return parts;
}

/** The level crossing's track: ballast, sleepers and rails across the highway. The arms and lights are animated. */
function levelCrossingParts(): RoadsidePart[] {
  const id = 'level-crossing' as const;
  const x = LEVEL_CROSSING_X;
  const z = HIGHWAY_Z;
  const span = 2 * TRACK_HALF_LENGTH_M;
  const parts: RoadsidePart[] = [];
  parts.push(box(id, x, z, 0, 3.8, 0.06, span, COLOUR.ballast));
  for (let dz = -TRACK_HALF_LENGTH_M + 1.2; dz <= TRACK_HALF_LENGTH_M - 1.2 + 1e-6; dz += 2.4) {
    parts.push(box(id, x, z + dz, 0, 3.4, 0.12, 0.35, COLOUR.sleeper));
  }
  for (const dx of [-0.72, 0.72]) parts.push(box(id, x + dx, z, 0.06, 0.14, 0.16, span, COLOUR.rail));
  // The barrier arms and the warning lights are animated (railCrossingRig.ts), so they are not static parts here.
  return parts;
}

/** Every roadside part, in a fixed order. Pure: the same every call. */
export function roadsideParts(): RoadsidePart[] {
  return [...fuelStopParts(), ...tollGateParts(), ...levelCrossingParts()];
}

/**
 * The footprints the roadside features occupy, for the scenery clearance (trees and buildings keep out of them). Each is
 * a rectangle around the feature, a little larger than its parts.
 */
export function roadsideFootprints(): RoadsideFootprint[] {
  return [
    { featureId: 'fuel-stop', x0: FUEL_CENTRE_X - 76, x1: FUEL_CENTRE_X + 76, z0: HIGHWAY_Z + 11, z1: HIGHWAY_Z + FORECOURT_LENGTH_M + 2 },
    { featureId: 'toll-gate', x0: TOLL_GATE_X - 8, x1: TOLL_GATE_X + 14, z0: HIGHWAY_Z - 19, z1: HIGHWAY_Z + 13 },
    { featureId: 'level-crossing', x0: LEVEL_CROSSING_X - 12, x1: LEVEL_CROSSING_X + 12, z0: HIGHWAY_Z - TRACK_HALF_LENGTH_M - 2, z1: HIGHWAY_Z + TRACK_HALF_LENGTH_M + 2 },
    { featureId: 'service-road', x0: SERVICE_X0 - EDGE_M - 2, x1: SERVICE_X1 + EDGE_M + 2, z0: SERVICE_CENTRE_Z - SERVICE_HALF_WIDTH_M - 2, z1: SERVICE_CENTRE_Z + SERVICE_HALF_WIDTH_M + 2 },
  ];
}
