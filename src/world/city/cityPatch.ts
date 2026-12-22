/*
 * The 4x4 test patch: the original city core, cells 0 to 3 on each axis. It is an 800 m square centred on the origin,
 * from node 0 to node 4. Pure: no Three.js. The 4K test page builds its roads, scenery, and cars from these functions.
 */
import { offsetPoint } from '../roadGeometry';
import type { RoadNetwork, RoadSegment } from '../roadTypes';
import { nodeX, nodeZ } from './cityLayout';

export const PATCH_CELL_MIN = 0;
export const PATCH_CELL_MAX = 3;

export interface PatchRect {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}

/** The patch's plan rectangle, metres. Its edges are the outer streets' centrelines. */
export function patchRect(): PatchRect {
  return { x0: nodeX(PATCH_CELL_MIN), x1: nodeX(PATCH_CELL_MAX + 1), z0: nodeZ(PATCH_CELL_MIN), z1: nodeZ(PATCH_CELL_MAX + 1) };
}

function insideRect(rect: PatchRect, x: number, z: number): boolean {
  return x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1;
}

/** The segment's middle point: its junction centre, or the middle sample of its centreline. */
function midpointOf(segment: RoadSegment): { x: number; z: number } | null {
  if (segment.junction) return segment.junction.centre;
  const points = segment.centerline?.points;
  if (!points || points.length === 0) return null;
  return points[Math.floor(points.length / 2)] ?? null;
}

/** Segments whose middle lies in the patch. A segment on the patch edge belongs to the patch that owns its middle. */
export function patchSegments(network: RoadNetwork): RoadSegment[] {
  const rect = patchRect();
  return network.segments.filter((segment) => {
    const mid = midpointOf(segment);
    return mid !== null && insideRect(rect, mid.x, mid.z);
  });
}

export interface CarSpot {
  readonly segmentId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** The car's yaw. Its forward is (sin yaw, cos yaw), as the game's vehicles use. */
  readonly yawRadians: number;
}

/**
 * One car per `every` straight street in the patch (a car on an outer street sits half a lane outside the square), alternating between the forward and the oncoming lane. A car sits on
 * the middle of its street, in its lane, facing the lane's direction. Junction pads take no car.
 */
export function patchCarSpots(network: RoadNetwork, every = 2): CarSpot[] {
  const spots: CarSpot[] = [];
  let count = 0;
  for (const segment of patchSegments(network)) {
    if (segment.kind === 'junction' || !segment.centerline) continue;
    const points = segment.centerline.points;
    const headings = segment.centerline.headings;
    if (points.length < 2) continue;
    count += 1;
    if (count % every !== 0) continue;
    const mid = Math.floor(points.length / 2);
    const point = points[mid];
    const heading = headings[mid];
    if (!point || heading === undefined) continue;
    const forwardLane = spots.length % 2 === 0;
    const laneOffset = (forwardLane ? 1 : -1) * segment.laneWidthMeters * 0.5;
    const onLane = offsetPoint(point, heading, laneOffset);
    spots.push({
      segmentId: segment.id,
      x: onLane.x,
      y: onLane.y,
      z: onLane.z,
      yawRadians: forwardLane ? heading : heading + Math.PI,
    });
  }
  return spots;
}
