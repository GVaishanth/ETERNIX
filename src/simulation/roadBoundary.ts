import { forwardFromYaw, rightFromYaw } from '../core/coordinates';
import { TWO_PI } from '../core/math';
import type { VehicleState } from '../core/types';
import type { VehicleConfig } from '../config/vehicleConfig';
import type { RoadNetwork, RoadSegment } from '../world/roadTypes';
import { WORLD_STREAMING_CONFIG } from '../config/worldStreamingConfig';
import { wrapToBase } from '../world/wrap/worldWrap';
import { LAUNCH_FLIGHT_ZONE_METERS, LAUNCH_LIP_EAST_ID, LAUNCH_LIP_ID } from '../world/city/launchLip';

/*
 * Arcade road boundary (Part 3). Custom code, no physics engine.
 *
 * The drivable region is the union of every segment's footprint: a rectangle for straights and dead-end spurs, an
 * annular sector for arcs, and a square for junction pads. Each footprint extends to the outer shoulder edge, so the
 * union is the region where the car may drive. Its boundary is where guardrails stand. Open junction mouths are not
 * boundary, because the pad and the arm share a border there.
 *
 * Signed distance: negative inside the drivable region, positive outside. Outside the region the union value is exact
 * (the distance to the nearest shape), so the car is pushed out along the true gradient. Inside the region the value
 * is the most negative per-shape distance. Its sign is always right, but its depth can be underestimated where two
 * shapes share a joint, because that joint is interior to the union.
 *
 * Constraint rules (applied after each fixed step, and only here):
 *   - Corners of the footprint are tested. Any corner outside the region is pushed back along the gradient, at most
 *   three iterations per step. The push moves the position only.
 *   - The velocity component along the outward normal is removed. Speed and lateral speed are rebuilt from the
 *     corrected world velocity, so the movement model keeps running from consistent values.
 *   - On contact, the remaining tangential speed is multiplied by a small retention factor, so a wall scrubs speed
 *     but never holds the car still.
 *   - Forces are never added. Nothing here accelerates the car, and the physics engine is not involved.
 */

const BOX_KIND = 'box';
const ARC_KIND = 'arc';

interface BoxShape {
  kind: typeof BOX_KIND;
  segmentId: string;
  /** Centre in XZ. */
  cx: number;
  cz: number;
  /** Local axes: forward (sin h, cos h) and right (cos h, -sin h). Axis-aligned boxes use h = 0. */
  heading: number;
  halfAlong: number;
  halfAcross: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Height range of the surface this shape is, metres. A car only meets a shape at its own level (see signedDistance). */
  minY: number;
  maxY: number;
  /** Height along a sloped street, from its centreline. Null when the surface is one height (see shapeAtLevel). */
  profile: readonly HeightSample[] | null;
}

interface ArcShape {
  kind: typeof ARC_KIND;
  segmentId: string;
  cx: number;
  cz: number;
  innerRadius: number;
  outerRadius: number;
  startAngle: number;
  /** Signed angular sweep in the atan2(z, x) frame. */
  sweep: number;
  /** Cap endpoints, precomputed: [inner0, outer0, inner1, outer1]. */
  cap0Inner: { x: number; z: number };
  cap0Outer: { x: number; z: number };
  cap1Inner: { x: number; z: number };
  cap1Outer: { x: number; z: number };
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Height range of the surface this shape is, metres. */
  minY: number;
  maxY: number;
  /** Height along a sloped street, from its centreline. Null when the surface is one height (see shapeAtLevel). */
  profile: readonly HeightSample[] | null;
}

/** A centreline sample in plan with its height. */
export interface HeightSample {
  readonly x: number;
  readonly z: number;
  readonly y: number;
}

export type BoundaryShape = BoxShape | ArcShape;

export interface RoadBoundary {
  shapes: BoundaryShape[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Bucket grid over the shapes' bounding boxes. Null when there are no shapes. Queries give the same answer without it. */
  grid: BoundaryGrid | null;
  /**
   * Period of a looping world, in metres, or null for a finite world. When set, `signedDistance` and `normalAt` treat the
   * shapes as a torus: a query also sees the shapes one period away, so the boundary is continuous across the seams.
   */
  periodMeters: number | null;
  /** Segments whose surface is dirt. A car on one of them is stepped with the dirt penalty (surfaceModel.ts). */
  dirtSegments?: ReadonlySet<string>;
  /**
   * Solid side walls of the underground road (the tunnel). A car on the floor that goes beyond a wall's edge is pushed back
   * to the edge. The walls are checked before the level fallback, so a car in the rock cannot escape to another level.
   */
  walls?: readonly WallPiece[];
}
/**
 * One piece of a solid wall: the side of an underground road segment, along x, at the floor. Beyond |z - cz| = halfWidth
 * the car is outside the road and meets the wall. Only east-west underground segments make walls.
 */
export interface WallPiece {
  segmentId: string;
  minX: number;
  maxX: number;
  cz: number;
  halfWidth: number;
  floorY: number;
}

/**
 * Only shapes within this distance of a seam are tested at the far image. A shape farther than this from a query is
 * never nearer than the best distance found by the base scan, so the torus result is exact for every point within
 * REACH of a road. Farther than that the distance is an upper bound. The boundary test only needs the sign there.
 */
const TORUS_REACH_METERS = 400;
const TORUS_OFFSETS = [-1, 0, 1] as const;

/**
 * Uniform bucket grid. buckets[row * cols + col] lists, in ascending order, the indices of every shape whose bounding box
 * touches that cell. `stamp` and `generation` de-duplicate shapes across cells within one query without allocating.
 */
export interface BoundaryGrid {
  readonly cellMeters: number;
  readonly originX: number;
  readonly originZ: number;
  readonly cols: number;
  readonly rows: number;
  readonly buckets: readonly (readonly number[])[];
  readonly stamp: Uint32Array;
  generation: number;
}

export interface SignedDistanceResult {
  distance: number;
  segmentId: string | null;
}

/** Gradient sampling distance, meters. */
export const GRADIENT_EPSILON_METERS = 0.02;
/** Extra clearance applied after a push, so the next test does not re-trigger on the same surface. */
export const PUSH_CLEARANCE_METERS = 0.002;
/** Maximum push-out iterations per fixed step. */
export const MAX_PUSH_ITERATIONS = 3;

function boxSignedDistance(shape: BoxShape, x: number, z: number): number {
  const dx = x - shape.cx;
  const dz = z - shape.cz;
  const forward = forwardFromYaw(shape.heading);
  const right = rightFromYaw(shape.heading);
  const u = Math.abs(dx * forward.x + dz * forward.z) - shape.halfAlong;
  const v = Math.abs(dx * right.x + dz * right.z) - shape.halfAcross;
  const outside = Math.hypot(Math.max(u, 0), Math.max(v, 0));
  return outside + Math.min(Math.max(u, v), 0);
}

function distanceToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lengthSq = abx * abx + abz * abz;
  const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lengthSq)) : 0;
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

/**
 * Exact signed distance to an annular sector. Angles are measured with atan2(z, x). The sector runs from startAngle
 * through `sweep`. Points whose angle lies in the sector use the radial distance, with the caps as a fallback. Points
 * outside the angular range are closest to a cap.
 */
function arcSignedDistance(shape: ArcShape, x: number, z: number): number {
  const dx = x - shape.cx;
  const dz = z - shape.cz;
  const radius = Math.hypot(dx, dz);
  const capDistance = Math.min(
    distanceToSegment(x, z, shape.cap0Inner.x, shape.cap0Inner.z, shape.cap0Outer.x, shape.cap0Outer.z),
    distanceToSegment(x, z, shape.cap1Inner.x, shape.cap1Inner.z, shape.cap1Outer.x, shape.cap1Outer.z),
  );

  const sweepSign = Math.sign(shape.sweep) || 1;
  const sweepMagnitude = Math.abs(shape.sweep);
  const angle = Math.atan2(dz, dx);
  const along = ((((angle - shape.startAngle) * sweepSign) % TWO_PI) + TWO_PI) % TWO_PI;
  const inAngularRange = along <= sweepMagnitude;

  if (!inAngularRange) return capDistance;

  const radialDistance = Math.abs(radius - (shape.innerRadius + shape.outerRadius) / 2) - (shape.outerRadius - shape.innerRadius) / 2;
  if (radialDistance <= 0) {
    // Inside the annulus: negative distance to the nearest boundary piece.
    return -Math.min(-radialDistance, capDistance);
  }
  return Math.min(radialDistance, capDistance);
}

function shapeSignedDistance(shape: BoundaryShape, x: number, z: number): number {
  return shape.kind === BOX_KIND ? boxSignedDistance(shape, x, z) : arcSignedDistance(shape, x, z);
}

/** Distance from a point to a shape's bounding box, a lower bound on the shape's distance. Used to skip far shapes. */
function boundsLowerBound(shape: BoundaryShape, x: number, z: number): number {
  const dx = Math.max(shape.minX - x, 0, x - shape.maxX);
  const dz = Math.max(shape.minZ - z, 0, z - shape.maxZ);
  return Math.hypot(dx, dz);
}

/**
 * A car is on a surface when its height is within this many metres of the surface's height range. It is about a car's
 * ride height, so a car on a bridge deck does not meet the road under the deck, and a car in a tunnel does not meet the
 * road on the mountain above it.
 */
export const LEVEL_TOLERANCE_METERS = 1;
/**
 * When no surface at the car's level lies within this distance, the car is judged against every surface, as it was
 * before levels. A car that is far from every road at its level (for example, a car that has left the road) is then
 * pushed back by the nearest road, not by a distance to a road at another level.
 */
const LEVEL_FALLBACK_METERS = 5;

/**
 * True when the shape's surface, at the point (x, z), is within LEVEL_TOLERANCE_METERS of the level. A shape with no
 * height data matches every level.
 */
function shapeAtLevel(shape: BoundaryShape, x: number, z: number, level: number | undefined): boolean {
  if (level === undefined) return true;
  if (shape.profile) return Math.abs(heightOnProfile(shape.profile, x, z) - level) <= LEVEL_TOLERANCE_METERS;
  if (!Number.isFinite(shape.minY)) return true;
  return Math.abs(shape.minY - level) <= LEVEL_TOLERANCE_METERS;
}

/** Height of a centreline profile at the point nearest to (x, z), interpolated along the nearest sample segment. */
function heightOnProfile(profile: readonly HeightSample[], x: number, z: number): number {
  const first = profile[0];
  if (!first) return 0;
  if (profile.length === 1) return first.y;
  let bestDistanceSquared = Infinity;
  let bestY = first.y;
  for (let k = 1; k < profile.length; k += 1) {
    const a = profile[k - 1];
    const b = profile[k];
    if (!a || !b) continue;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lengthSquared = abx * abx + abz * abz;
    const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lengthSquared)) : 0;
    const px = a.x + abx * t - x;
    const pz = a.z + abz * t - z;
    const distanceSquared = px * px + pz * pz;
    if (distanceSquared < bestDistanceSquared) {
      bestDistanceSquared = distanceSquared;
      bestY = a.y + (b.y - a.y) * t;
    }
  }
  return bestY;
}

/**
 * Height data of a segment's surface: its height range, and for a sloped street its centreline profile. A junction pad
 * is one height, its centre's. A segment with no height data matches every level (its range is unbounded).
 */
function segmentHeights(segment: RoadSegment): { minY: number; maxY: number; profile: HeightSample[] | null } {
  if (segment.junction) {
    const y = segment.junction.centre.y;
    return { minY: y, maxY: y, profile: null };
  }
  const points = segment.centerline?.points ?? [];
  if (points.length === 0) return { minY: -Infinity, maxY: Infinity, profile: null };
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  // A level street keeps no profile: its one height is exact everywhere along it.
  if (maxY - minY < 1e-9) return { minY, maxY, profile: null };
  return { minY, maxY, profile: points.map((point) => ({ x: point.x, z: point.z, y: point.y })) };
}

function boxShapeFromSegment(segment: RoadSegment, heading: number, centre: { x: number; z: number }, halfAlong: number, halfAcross: number): BoxShape {
  const forward = forwardFromYaw(heading);
  const right = rightFromYaw(heading);
  const ex = Math.abs(forward.x) * halfAlong + Math.abs(right.x) * halfAcross;
  const ez = Math.abs(forward.z) * halfAlong + Math.abs(right.z) * halfAcross;
  return {
    kind: BOX_KIND,
    segmentId: segment.id,
    cx: centre.x,
    cz: centre.z,
    heading,
    halfAlong,
    halfAcross,
    minX: centre.x - ex,
    maxX: centre.x + ex,
    minZ: centre.z - ez,
    maxZ: centre.z + ez,
    ...segmentHeights(segment),
  };
}

/** Builds the boundary shapes for every segment of a network. Deterministic, pure. */
/** Height limit of the flight zone: unbounded in practice, so a car in the air at any level is inside it. Metres. */
const FLIGHT_ZONE_LEVEL_METERS = 1000;

/**
 * The flight zone past a launch lip's far end: a box the same width as the lip, with no height limit, so a car that has
 * driven off the lip is still inside the drivable region while it is in the air.
 */
function flightZoneShape(segment: RoadSegment, end: { x: number; z: number }, heading: number, halfWidth: number): BoxShape {
  const forward = forwardFromYaw(heading);
  const halfAlong = LAUNCH_FLIGHT_ZONE_METERS / 2;
  const centre = { x: end.x + forward.x * halfAlong, z: end.z + forward.z * halfAlong };
  const shape = boxShapeFromSegment(segment, heading, centre, halfAlong, halfWidth);
  return { ...shape, minY: -FLIGHT_ZONE_LEVEL_METERS, maxY: FLIGHT_ZONE_LEVEL_METERS };
}

export function buildRoadBoundary(network: RoadNetwork): RoadBoundary {
  const shapes: BoundaryShape[] = [];
  for (const segment of network.segments) {
    const halfWidth = segment.boundaryHalfWidthMeters;
    if (segment.kind === 'junction' && segment.junction) {
      const c = segment.junction.centre;
      shapes.push(boxShapeFromSegment(segment, 0, { x: c.x, z: c.z }, halfWidth, halfWidth));
    } else if (segment.kind === 'straight') {
      const start = segment.ports.find((port) => port.id === 'start');
      const end = segment.ports.find((port) => port.id === 'end');
      if (!start || !end) throw new Error(`Straight ${segment.id} is missing a port.`);
      const heading = Math.atan2(end.position.x - start.position.x, end.position.z - start.position.z);
      const length = Math.hypot(end.position.x - start.position.x, end.position.z - start.position.z);
      const centre = { x: (start.position.x + end.position.x) / 2, z: (start.position.z + end.position.z) / 2 };
      shapes.push(boxShapeFromSegment(segment, heading, centre, length / 2, halfWidth));
      if (segment.id === LAUNCH_LIP_ID || segment.id === LAUNCH_LIP_EAST_ID) shapes.push(flightZoneShape(segment, end.position, heading, halfWidth));
    } else if (segment.kind === 'arc' && segment.arc) {
      shapes.push(arcShapeFromSegment(segment, segment.arc.centre.x, segment.arc.centre.z, segment.arc.radiusMeters, segment.arc.turnRadians, halfWidth));
    }
  }

  const walls = wallsForUnderground(network);

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const shape of shapes) {
    minX = Math.min(minX, shape.minX);
    maxX = Math.max(maxX, shape.maxX);
    minZ = Math.min(minZ, shape.minZ);
    maxZ = Math.max(maxZ, shape.maxZ);
  }
  return {
    shapes,
    minX,
    maxX,
    minZ,
    maxZ,
    grid: buildBoundaryGrid(shapes, WORLD_STREAMING_CONFIG.boundaryIndexCellMeters),
    periodMeters: network.periodMeters ?? null,
    dirtSegments: new Set(network.segments.filter((segment) => segment.surface === 'dirt').map((segment) => segment.id)),
    walls,
  };
}

/**
 * Walls for the underground road. Each underground east-west straight or junction pad gives one piece along its x-span,
 * on both sides of its road. Other segments (the cross streets over the tunnel, which are on the mountain) make no wall.
 */
function wallsForUnderground(network: RoadNetwork): WallPiece[] {
  const walls: WallPiece[] = [];
  for (const segment of network.segments) {
    if (!segment.underground) continue;
    const halfWidth = segment.boundaryHalfWidthMeters;
    if (segment.kind === 'junction' && segment.junction) {
      const c = segment.junction.centre;
      walls.push({ segmentId: segment.id, minX: c.x - halfWidth, maxX: c.x + halfWidth, cz: c.z, halfWidth, floorY: c.y });
    } else if (segment.kind === 'straight') {
      const start = segment.ports.find((port) => port.id === 'start');
      const end = segment.ports.find((port) => port.id === 'end');
      if (!start || !end) continue;
      // Only an east-west run is a wall: its sides are the lines z = cz +- halfWidth.
      if (Math.abs(end.position.z - start.position.z) > 1e-6) continue;
      const heights = segmentHeights(segment);
      walls.push({
        segmentId: segment.id,
        minX: Math.min(start.position.x, end.position.x),
        maxX: Math.max(start.position.x, end.position.x),
        cz: start.position.z,
        halfWidth,
        floorY: heights.minY,
      });
    }
  }
  return walls;
}

/** How far beyond a wall's edge the wall still acts. A little more than the level fallback reach, so the bore's rock is covered. */
const WALL_REACH_METERS = LEVEL_FALLBACK_METERS + 1;

/**
 * Wall distance for a car at `level`: the distance outside the nearest wall piece it is beyond, or null when it is inside
 * the walls (or no wall applies). Torus worlds test the nearest image of each piece, as signedDistanceAt does.
 */
function wallDistance(boundary: RoadBoundary, x: number, z: number, level: number): SignedDistanceResult | null {
  const walls = boundary.walls;
  if (!walls || walls.length === 0) return null;
  const period = boundary.periodMeters;
  const bx = period === null ? x : wrapToBase(x, period);
  const bz = period === null ? z : wrapToBase(z, period);
  const offsets = period === null ? [0] : TORUS_OFFSETS;
  let best: SignedDistanceResult | null = null;
  for (const wall of walls) {
    if (Math.abs(level - wall.floorY) > LEVEL_TOLERANCE_METERS) continue;
    // The piece applies when some x-image of the point lies in its span. Its z distance is taken to the nearest z-image,
    // so a far image of the wall never counts as the wall the car is beyond.
    let inSpan = false;
    for (const ox of offsets) {
      const px = bx + (period === null ? 0 : ox * period);
      if (px >= wall.minX && px <= wall.maxX) inSpan = true;
    }
    if (!inSpan) continue;
    let dz = Infinity;
    for (const oz of offsets) {
      const pz = bz + (period === null ? 0 : oz * period);
      dz = Math.min(dz, Math.abs(pz - wall.cz));
    }
    const outside = dz - wall.halfWidth;
    // The wall is a band just beside the road, not the whole line: beyond WALL_REACH_METERS the car is far from the bore
    // and the ordinary rules apply (the same line of cars on the highway must not be pulled to the tunnel).
    if (outside > 0 && outside <= WALL_REACH_METERS && (!best || outside < best.distance)) best = { distance: outside, segmentId: wall.segmentId };
  }
  return best;
}

function arcShapeFromSegment(segment: RoadSegment, cx: number, cz: number, radius: number, turnRadians: number, halfWidth: number): ArcShape {
  const start = segment.ports.find((port) => port.id === 'start');
  const end = segment.ports.find((port) => port.id === 'end');
  if (!start || !end) throw new Error(`Arc ${segment.id} is missing a port.`);
  // Sweep in the atan2(z, x) frame. The point moves through angle -turn about the centre, so this is -turnRadians.
  const sweep = -turnRadians;
  const startAngle = Math.atan2(start.position.z - cz, start.position.x - cx);
  const innerRadius = radius - halfWidth;
  const outerRadius = radius + halfWidth;
  const endAngle = startAngle + sweep;
  const at = (angle: number, r: number) => ({ x: cx + r * Math.cos(angle), z: cz + r * Math.sin(angle) });
  const cap0Inner = at(startAngle, innerRadius);
  const cap0Outer = at(startAngle, outerRadius);
  const cap1Inner = at(endAngle, innerRadius);
  const cap1Outer = at(endAngle, outerRadius);

  // Bounding box: all four cap points, plus any axis extreme of the arc inside the sweep.
  const xs: number[] = [cap0Inner.x, cap0Outer.x, cap1Inner.x, cap1Outer.x];
  const zs: number[] = [cap0Inner.z, cap0Outer.z, cap1Inner.z, cap1Outer.z];
  for (const axisAngle of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const along = ((((axisAngle - startAngle) * Math.sign(sweep || 1)) % TWO_PI) + TWO_PI) % TWO_PI;
    if (along <= Math.abs(sweep)) {
      xs.push(cx + outerRadius * Math.cos(axisAngle), cx + innerRadius * Math.cos(axisAngle));
      zs.push(cz + outerRadius * Math.sin(axisAngle), cz + innerRadius * Math.sin(axisAngle));
    }
  }
  return {
    kind: ARC_KIND,
    segmentId: segment.id,
    cx,
    cz,
    innerRadius,
    outerRadius,
    startAngle,
    sweep,
    cap0Inner,
    cap0Outer,
    cap1Inner,
    cap1Outer,
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
    ...segmentHeights(segment),
  };
}

/** Signed distance to the drivable region, and the id of the nearest segment. Negative inside. */
/** Reference implementation: scans every shape. Kept for tests and as the fallback outside the grid. */
export function signedDistanceReference(boundary: RoadBoundary, x: number, z: number, level?: number): SignedDistanceResult {
  let best = Infinity;
  let bestId: string | null = null;
  for (const shape of boundary.shapes) {
    if (!shapeAtLevel(shape, x, z, level)) continue;
    // A shape's distance is at least its bounding-box distance, so it cannot beat `best` if that bound already does not.
    if (boundsLowerBound(shape, x, z) >= best) continue;
    const d = shapeSignedDistance(shape, x, z);
    // Union: take the smallest signed distance. Inside any shape is negative, so the minimum is correct.
    if (d < best) {
      best = d;
      bestId = shape.segmentId;
    }
  }
  return { distance: best, segmentId: bestId };
}

/** Builds the bucket grid. Shapes are registered in every cell their bounding box touches. */
export function buildBoundaryGrid(shapes: readonly BoundaryShape[], cellMeters: number): BoundaryGrid | null {
  if (shapes.length === 0) return null;
  if (!(cellMeters > 0)) throw new Error(`Boundary grid cell must be positive, got ${cellMeters}`);
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const shape of shapes) {
    minX = Math.min(minX, shape.minX);
    minZ = Math.min(minZ, shape.minZ);
    maxX = Math.max(maxX, shape.maxX);
    maxZ = Math.max(maxZ, shape.maxZ);
  }
  const cols = Math.floor((maxX - minX) / cellMeters) + 1;
  const rows = Math.floor((maxZ - minZ) / cellMeters) + 1;
  const buckets: number[][] = Array.from({ length: cols * rows }, () => []);
  shapes.forEach((shape, index) => {
    const c0 = Math.floor((shape.minX - minX) / cellMeters);
    const c1 = Math.floor((shape.maxX - minX) / cellMeters);
    const r0 = Math.floor((shape.minZ - minZ) / cellMeters);
    const r1 = Math.floor((shape.maxZ - minZ) / cellMeters);
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) buckets[r * cols + c]?.push(index);
    }
  });
  return { cellMeters, originX: minX, originZ: minZ, cols, rows, buckets, stamp: new Uint32Array(shapes.length), generation: 0 };
}

/**
 * Signed distance to the drivable region, and the id of the nearest segment. Negative inside.
 *
 * Grid search. The query cell is scanned in square rings. After ring r, every shape not yet seen lies at least r cells
 * away from the query point, so its distance is at least r * cell. The search stops as soon as the best distance found
 * is below that bound. Ties go to the lowest shape index, as in the reference scan, so the result is identical.
 */
/**
 * Signed distance to the drivable region, seen at a height. With `level` (the car's height, metres), only the surfaces
 * within LEVEL_TOLERANCE_METERS of that height count, so a road above or below does not make the car's footprint
 * inside. With no level, every surface counts, as before. If no surface at the car's level is within
 * LEVEL_FALLBACK_METERS, the answer is the level-blind one.
 */
export function signedDistance(boundary: RoadBoundary, x: number, z: number, level?: number): SignedDistanceResult {
  if (level === undefined) return signedDistanceAt(boundary, x, z, undefined);
  const wall = wallDistance(boundary, x, z, level);
  if (wall) return wall;
  const atLevel = signedDistanceAt(boundary, x, z, level);
  if (atLevel.distance <= LEVEL_FALLBACK_METERS) return atLevel;
  return signedDistanceAt(boundary, x, z, undefined);
}

function signedDistanceAt(boundary: RoadBoundary, x: number, z: number, level: number | undefined): SignedDistanceResult {
  const period = boundary.periodMeters;
  if (period === null) return baseSignedDistance(boundary, x, z, level);
  // Torus: the base domain is [origin, origin + period), aligned to the lattice. The nearest image of each shape is tested near each seam.
  const bx = wrapToBase(x, period);
  const bz = wrapToBase(z, period);
  let best = baseSignedDistance(boundary, bx, bz, level);
  for (const ox of TORUS_OFFSETS) {
    for (const oz of TORUS_OFFSETS) {
      if (ox === 0 && oz === 0) continue;
      const px = bx + ox * period;
      const pz = bz + oz * period;
      // The image point lies outside the shapes' bounds by more than the reach, so every shape is farther than the best.
      if (px < boundary.minX - TORUS_REACH_METERS || px > boundary.maxX + TORUS_REACH_METERS) continue;
      if (pz < boundary.minZ - TORUS_REACH_METERS || pz > boundary.maxZ + TORUS_REACH_METERS) continue;
      const candidate = baseSignedDistance(boundary, px, pz, level);
      if (candidate.distance < best.distance) best = candidate;
    }
  }
  return best;
}

/** Signed distance to the nearest shape on the unwrapped plane. Used directly by finite worlds. */
function baseSignedDistance(boundary: RoadBoundary, x: number, z: number, level: number | undefined): SignedDistanceResult {
  const grid = boundary.grid;
  if (!grid) return signedDistanceReference(boundary, x, z, level);
  const gx = Math.floor((x - grid.originX) / grid.cellMeters);
  const gz = Math.floor((z - grid.originZ) / grid.cellMeters);
  // Outside the grid the reference scan is used. Road shapes are inside it, so this path is rare.
  if (gx < 0 || gz < 0 || gx >= grid.cols || gz >= grid.rows) return signedDistanceReference(boundary, x, z, level);

  grid.generation = grid.generation >= 0xfffffff0 ? 1 : grid.generation + 1;
  const generation = grid.generation;
  let best = Infinity;
  let bestIndex = -1;
  const maxRing = Math.max(grid.cols, grid.rows);
  for (let ring = 0; ring <= maxRing; ring += 1) {
    for (let row = gz - ring; row <= gz + ring; row += 1) {
      if (row < 0 || row >= grid.rows) continue;
      const onEdgeRow = row === gz - ring || row === gz + ring;
      const step = onEdgeRow ? 1 : 2 * ring;
      for (let col = gx - ring; col <= gx + ring; col += step) {
        if (col < 0 || col >= grid.cols) continue;
        const bucket = grid.buckets[row * grid.cols + col];
        if (!bucket) continue;
        for (const index of bucket) {
          if (grid.stamp[index] === generation) continue;
          grid.stamp[index] = generation;
          const shape = boundary.shapes[index];
          if (!shape) continue;
          if (!shapeAtLevel(shape, x, z, level)) continue;
          if (boundsLowerBound(shape, x, z) > best) continue;
          const d = shapeSignedDistance(shape, x, z);
          if (d < best || (d === best && index < bestIndex)) {
            best = d;
            bestIndex = index;
          }
        }
      }
    }
    if (best < ring * grid.cellMeters) break;
  }
  const winner = bestIndex >= 0 ? boundary.shapes[bestIndex] : undefined;
  return { distance: best, segmentId: winner ? winner.segmentId : null };
}

/** Outward unit normal of the boundary at (x, z), from the numeric gradient of the signed distance. */
export function normalAt(boundary: RoadBoundary, x: number, z: number, level?: number): { x: number; z: number } {
  const e = GRADIENT_EPSILON_METERS;
  const gx = signedDistance(boundary, x + e, z, level).distance - signedDistance(boundary, x - e, z, level).distance;
  const gz = signedDistance(boundary, x, z + e, level).distance - signedDistance(boundary, x, z - e, level).distance;
  const length = Math.hypot(gx, gz);
  if (!(length > 1e-9)) return { x: 0, z: 0 };
  return { x: gx / length, z: gz / length };
}

export interface ConstraintFootprint {
  rearMeters: number;
  frontMeters: number;
  halfWidthMeters: number;
  tangentialRetentionPerStep: number;
}

export function footprintFromConfig(config: VehicleConfig): ConstraintFootprint {
  return {
    rearMeters: config.footprintRearMeters,
    frontMeters: config.footprintFrontMeters,
    halfWidthMeters: config.footprintHalfWidthMeters,
    tangentialRetentionPerStep: config.wallTangentialRetentionPerStep,
  };
}

export interface ConstraintResult {
  state: VehicleState;
  /** True when at least one footprint corner was outside the drivable region before correction. */
  contact: boolean;
  /** Segment nearest the car after correction, or null when the boundary is empty. */
  segmentId: string | null;
  /** Largest outside distance found before correction, meters. Zero when there was no contact. */
  maxPenetrationMeters: number;
}

/** Footprint corners in world XZ, from the rear-axle position and heading. */
function footprintCorners(x: number, z: number, yaw: number, fp: ConstraintFootprint): Array<{ x: number; z: number }> {
  const forward = forwardFromYaw(yaw);
  const right = rightFromYaw(yaw);
  const corners: Array<{ x: number; z: number }> = [];
  for (const along of [fp.frontMeters, -fp.rearMeters]) {
    for (const side of [fp.halfWidthMeters, -fp.halfWidthMeters]) {
      corners.push({
        x: x + forward.x * along + right.x * side,
        z: z + forward.z * along + right.z * side,
      });
    }
  }
  return corners;
}

/**
 * Keeps the car inside the drivable region. Pure: returns a new state. Only the position and the two velocity components
 * change. Heading, steer, pedals, and the cosmetic body are untouched, so the movement model is not fought.
 */
export function constrainVehicleToRoad(state: VehicleState, boundary: RoadBoundary, fp: ConstraintFootprint): ConstraintResult {
  if (boundary.shapes.length === 0) {
    return { state, contact: false, segmentId: null, maxPenetrationMeters: 0 };
  }

  let x = state.position.x;
  let z = state.position.z;
  // The car's height picks the surfaces it meets. A road above or below at another height does not count.
  const level = state.position.y;
  let contact = false;
  let maxPenetration = 0;
  let contactNormal: { x: number; z: number } | null = null;

  for (let iteration = 0; iteration < MAX_PUSH_ITERATIONS; iteration += 1) {
    const corners = footprintCorners(x, z, state.yaw, fp);
    let worstDistance = 0;
    let worstCorner: { x: number; z: number } | null = null;
    for (const corner of corners) {
      const d = signedDistance(boundary, corner.x, corner.z, level).distance;
      if (d > worstDistance) {
        worstDistance = d;
        worstCorner = corner;
      }
    }
    if (!worstCorner || worstDistance <= 0) break;

    const n = normalAt(boundary, worstCorner.x, worstCorner.z, level);
    if (iteration === 0) {
      contact = true;
      maxPenetration = worstDistance;
      contactNormal = n;
    }
    // Push the car back along the normal, by the outside distance plus a clearance.
    const push = worstDistance + PUSH_CLEARANCE_METERS;
    x -= n.x * push;
    z -= n.z * push;
  }

  if (!contact) {
    const nearest = signedDistance(boundary, x, z, level).segmentId;
    return { state, contact: false, segmentId: nearest, maxPenetrationMeters: 0 };
  }

  // Velocity: remove the outward normal component, then scrub the tangential part slightly.
  const forward = forwardFromYaw(state.yaw);
  const right = rightFromYaw(state.yaw);
  let vx = forward.x * state.speed + right.x * state.lateralSpeed;
  let vz = forward.z * state.speed + right.z * state.lateralSpeed;
  const n = contactNormal ?? { x: 0, z: 0 };
  const outward = vx * n.x + vz * n.z;
  if (outward > 0) {
    vx -= outward * n.x;
    vz -= outward * n.z;
  }
  vx *= fp.tangentialRetentionPerStep;
  vz *= fp.tangentialRetentionPerStep;

  const speed = vx * forward.x + vz * forward.z;
  const lateralSpeed = vx * right.x + vz * right.z;
  const nearest = signedDistance(boundary, x, z, level).segmentId;

  return {
    state: {
      ...state,
      position: { x, y: state.position.y, z },
      speed,
      lateralSpeed,
    },
    contact: true,
    segmentId: nearest,
    maxPenetrationMeters: maxPenetration,
  };
}

