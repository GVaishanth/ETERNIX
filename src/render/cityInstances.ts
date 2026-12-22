import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import {
  LAMP_COLOUR,
  POLE_COLOUR,
  SIGN_COLOUR,
  TRUNK_COLOUR,
  type CityBuilding,
  type CityField,
  type CityScenery,
  type LandmarkPart,
} from '../world/city/cityScenery';
import { BARN_RIDGE_M, BARN_SETBACK_M, BARN_WALL_M } from '../world/city/farmLayout';
import type { RoadsidePart } from '../world/city/roadsideLayout';
import { NETWORK_PROFILE } from '../world/roadBuilders';

/*
 * Pure instance data for the city scenery (Part 5). Converts the scenery description into matrices and colours for four
 * shared unit meshes: box, cylinder, cone, and sphere. Every unit mesh has its base on y = 0 (or its centre, for the
 * sphere), so an instance's matrix places it directly in world space. No geometry is created per instance.
 */

export interface CityInstance {
  /** Column-major 4 x 4, as Matrix4.elements. */
  matrix: number[];
  colour: number;
}

export interface CityInstanceSet {
  boxes: CityInstance[];
  cylinders: CityInstance[];
  cones: CityInstance[];
  crowns: CityInstance[];
  /** Lamp heads, in their own set so their emissive glow can change at night without touching other boxes. */
  lampHeads: CityInstance[];
  /** One flat light pool per lamp, drawn on the ground under it. Used at night only. */
  lampPools: CityInstance[];
}

/** Diameter of the light pool under a street lamp, metres. */
export const LAMP_POOL_DIAMETER_M = 14;
/** Height of the light pool above the ground, metres. Above the road surface, so it does not z-fight. */
const LAMP_POOL_HEIGHT_M = 0.06;

const QUARTER_TURN = new Euler(0, Math.PI / 4, 0);
const SIGN_POST_HEIGHT_M = 5;
const SIGN_PANEL_BASE_M = 4.4;
const LAMP_RADIUS_M = 0.12;
const SIGN_POST_RADIUS_M = 0.1;
const TRUNK_RADIUS_M = 0.25;
/** Height of a pine's crown per metre of its radius. */
const PINE_HEIGHT_RATIO = 3.2;

function instance(x: number, y: number, z: number, sx: number, sy: number, sz: number, colour: number, rotationY = 0): CityInstance {
  const position = new Vector3(x, y, z);
  const quaternion = new Quaternion().setFromEuler(new Euler(0, rotationY, 0));
  const scale = new Vector3(sx, sy, sz);
  const matrix = new Matrix4().compose(position, quaternion, scale);
  return { matrix: matrix.toArray(), colour };
}

function partInstance(part: LandmarkPart | RoadsidePart, into: CityInstanceSet): void {
  if (part.shape === 'box') {
    into.boxes.push(instance(part.x, part.baseY, part.z, part.sx, part.sy, part.sz, part.colour));
  } else if (part.shape === 'cylinder') {
    into.cylinders.push(instance(part.x, part.baseY, part.z, part.radius, part.height, part.radius, part.colour));
  } else {
    into.cones.push(instance(part.x, part.baseY, part.z, part.radius, part.height, part.radius, part.colour, QUARTER_TURN.y));
  }
}

/** Hay stripes alternate between these two colours, one stripe per STRIPE_M of field depth. */
const HAY_COLOURS = [0xd8b964, 0xc2a251] as const;
const HAY_STRIPE_M = 14;
/** Hay sits just above the ground, so it never z-fights with it. The access road is kept clear of it (farmLayout.ts). */
const HAY_BASE_M = 0.02;
const HAY_HEIGHT_M = 0.02;
const BARN_ROOF_COLOUR = 0x4a4a4a;
/** The dirt of the access road (roadRenderShared.ts). The apron is the same colour, so it reads as the road's end. */
const BARN_APRON_COLOUR = 0x7a6447;
/** The apron sits just above the ground, the same as the hay, and its top reaches the road's dirt (roadMeshData.ts). */
const BARN_APRON_BASE_M = 0.02;
const BARN_APRON_HEIGHT_M = 0.06;
/** The apron overlaps the wall by this much, so no gap shows at the join. */
const BARN_APRON_OVERLAP_M = 0.5;
const ROOF_THICKNESS_M = 0.3;
const GABLE_STEPS = 3;

/**
 * A box rotated about z, with its centre at (cx, cy, cz). The unit box has its base on y = 0, so the base is moved by the
 * rotated half-height, which puts the centre where asked.
 */
function slopedBox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rotationZ: number, colour: number): CityInstance {
  const quaternion = new Quaternion().setFromEuler(new Euler(0, 0, rotationZ));
  const halfHeight = new Vector3(0, sy / 2, 0).applyQuaternion(quaternion);
  const position = new Vector3(cx, cy, cz).sub(halfHeight);
  const matrix = new Matrix4().compose(position, quaternion, new Vector3(sx, sy, sz));
  return { matrix: matrix.toArray(), colour };
}

/**
 * A barn: walls, a gable infill at each end (stepped, so it reads as a triangle from outside), and two roof panels that
 * meet at the ridge. The ridge runs along the footprint's depth, so the gable ends face the access road.
 */
/** Boxes one barn is built from: the wall, two gable infill pieces per step, the two roof panels, and the dirt apron. */
export const BARN_BOX_COUNT = 1 + 2 * GABLE_STEPS + 2 + 1;

/** Boxes one hay field is built from: one per stripe and per side of its access band (see fieldInstances). */
export function hayBoxCount(field: CityField): number {
  const { hay, accessX, accessBandHalfM } = field;
  let sides = 0;
  if (accessX - accessBandHalfM > hay.x0) sides += 1;
  if (hay.x1 > accessX + accessBandHalfM) sides += 1;
  const stripes = Math.ceil((hay.z1 - hay.z0 - 1e-6) / HAY_STRIPE_M);
  return stripes * sides;
}

function barnInstances(building: CityBuilding, into: CityInstanceSet): void {
  const f = building.footprint;
  const cx = (f.x0 + f.x1) / 2;
  const cz = (f.z0 + f.z1) / 2;
  const width = f.x1 - f.x0;
  const depth = f.z1 - f.z0;
  const wall = BARN_WALL_M;
  const rise = BARN_RIDGE_M - BARN_WALL_M;
  into.boxes.push(instance(cx, 0, cz, width, wall, depth, building.colour));
  const stepHeight = rise / GABLE_STEPS;
  for (let k = 0; k < GABLE_STEPS; k += 1) {
    const y = wall + k * stepHeight;
    const infillWidth = width * (1 - ((k + 0.5) * stepHeight) / rise);
    for (const z of [f.z0 + 0.2, f.z1 - 0.6]) {
      into.boxes.push(instance(cx, y, z, infillWidth, stepHeight, 0.4, building.colour));
    }
  }
  const theta = Math.atan2(rise, width / 2);
  const panelLength = Math.hypot(width / 2, rise);
  for (const side of [1, -1]) {
    // The panel's centre is halfway from the ridge to the eave. A positive side slopes down to the east, so it turns clockwise.
    into.boxes.push(
      slopedBox(cx + (side * width) / 4, wall + rise / 2 + ROOF_THICKNESS_M / 2, cz, panelLength, ROOF_THICKNESS_M, depth, side > 0 ? -theta : theta, BARN_ROOF_COLOUR),
    );
  }
  // The access road ends BARN_SETBACK_M north of the wall (farmLayout.ts), and that gap is not road. The apron fills it with
  // the road's dirt, from just inside the wall to the road's end, so the dirt road visibly reaches its barn.
  const apronZ0 = f.z1 - BARN_APRON_OVERLAP_M;
  const apronZ1 = f.z1 + BARN_SETBACK_M;
  into.boxes.push(instance(cx, BARN_APRON_BASE_M, (apronZ0 + apronZ1) / 2, NETWORK_PROFILE.roadWidthMeters, BARN_APRON_HEIGHT_M, apronZ1 - apronZ0, BARN_APRON_COLOUR));
}

/** Concrete colour of the tunnel's raised walks. */
/*
 * The tunnel's walks are not instances: they are built with the bore, per streamed chunk (tunnelBore.ts), so they join
 * end to end. See tunnelWalkForChunk and tunnelWalkWhole.
 */

/** A hay field: alternating stripes across it, with a clear band on each side of the access road. */
function fieldInstances(field: CityField, into: CityInstanceSet): void {
  const { hay, accessX, accessBandHalfM } = field;
  const pieces: [number, number][] = [
    [hay.x0, accessX - accessBandHalfM],
    [accessX + accessBandHalfM, hay.x1],
  ];
  let k = 0;
  for (let z = hay.z0; z < hay.z1 - 1e-6; z += HAY_STRIPE_M, k += 1) {
    const z1 = Math.min(z + HAY_STRIPE_M, hay.z1);
    const colour = HAY_COLOURS[k % HAY_COLOURS.length] ?? HAY_COLOURS[0];
    for (const [a, b] of pieces) {
      if (b > a) into.boxes.push(instance((a + b) / 2, HAY_BASE_M, (z + z1) / 2, b - a, HAY_HEIGHT_M, z1 - z, colour));
    }
  }
}

export function buildCityInstances(scenery: CityScenery): CityInstanceSet {
  const set: CityInstanceSet = { boxes: [], cylinders: [], cones: [], crowns: [], lampHeads: [], lampPools: [] };

  for (const field of scenery.fields) fieldInstances(field, set);

  for (const building of scenery.buildings) {
    if (building.kind === 'barn') {
      barnInstances(building, set);
      continue;
    }
    const { footprint } = building;
    const cx = (footprint.x0 + footprint.x1) / 2;
    const cz = (footprint.z0 + footprint.z1) / 2;
    const sx = footprint.x1 - footprint.x0;
    const sz = footprint.z1 - footprint.z0;
    set.boxes.push(instance(cx, 0, cz, sx, building.heightMeters, sz, building.colour));
    if (building.pitchedRoof) {
      // Square pyramid roof. A four-sided cone rotated a quarter turn has its corners on the footprint diagonals.
      const radius = Math.SQRT2 * Math.max(sx, sz) / 2;
      set.cones.push(instance(cx, building.heightMeters, cz, radius, 3, radius, 0x5c4a40, QUARTER_TURN.y));
    }
  }

  for (const part of scenery.landmarkParts) partInstance(part, set);
  for (const part of scenery.roadside) partInstance(part, set);

  // Lamps stand on the ground under them (baseY), so a pole on the hillside is not sunk into the slope or left in the air.
  for (const lamp of scenery.lamps) {
    set.cylinders.push(instance(lamp.x, lamp.baseY, lamp.z, LAMP_RADIUS_M, lamp.heightMeters, LAMP_RADIUS_M, POLE_COLOUR));
    set.lampHeads.push(instance(lamp.x, lamp.baseY + lamp.heightMeters, lamp.z, 0.7, 0.25, 0.5, LAMP_COLOUR));
    set.lampPools.push(instance(lamp.x, lamp.baseY + LAMP_POOL_HEIGHT_M, lamp.z, LAMP_POOL_DIAMETER_M, 1, LAMP_POOL_DIAMETER_M, 0xffffff));
  }

  for (const sign of scenery.signs) {
    set.cylinders.push(instance(sign.x, 0, sign.z, SIGN_POST_RADIUS_M, SIGN_POST_HEIGHT_M, SIGN_POST_RADIUS_M, POLE_COLOUR));
    set.boxes.push(instance(sign.x, SIGN_PANEL_BASE_M, sign.z, 0.15, 1.2, 4, SIGN_COLOUR));
  }

  for (const tree of scenery.trees) {
    set.cylinders.push(instance(tree.x, tree.baseY, tree.z, TRUNK_RADIUS_M, tree.trunkHeight, TRUNK_RADIUS_M, TRUNK_COLOUR));
    if (tree.kind === 'pine') {
      // A pine is a cone on the trunk: its base sits at the top of the trunk, and it is taller than it is wide.
      set.cones.push(instance(tree.x, tree.baseY + tree.trunkHeight, tree.z, tree.crownRadius, tree.crownRadius * PINE_HEIGHT_RATIO, tree.crownRadius, tree.colour));
      continue;
    }
    const crownY = tree.baseY + tree.trunkHeight + tree.crownRadius * 0.6;
    const crown = new Matrix4().compose(
      new Vector3(tree.x, crownY, tree.z),
      new Quaternion(),
      new Vector3(tree.crownRadius, tree.crownRadius, tree.crownRadius),
    );
    set.crowns.push({ matrix: crown.toArray(), colour: tree.colour });
  }

  return set;
}
