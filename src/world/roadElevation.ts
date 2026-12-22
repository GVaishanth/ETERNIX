/*
 * Road height and grade, read from the lane graph.
 *
 * Every lane keeps the height of its centreline (offsets are horizontal), so the surface under a car is the height of
 * the nearest lane sample, interpolated along the lane. The grade is rise over run along the lane's own travel
 * direction. A car heading the other way on a road sees the opposite sign, so the lookup also takes the car's yaw.
 *
 * Lookups use a spatial grid over the lane samples. On a looping graph the query is tried at each wrap image, so a car
 * on one side of the seam finds the road on the other side. A graph where every sample is at height 0 returns zero
 * without searching, so the flat game costs nothing extra.
 *
 * Crossings at different heights (a tunnel's underpass, or a cross street over it) are told apart by heading. The lookup
 * only takes lanes aligned with the car (within about 60 degrees), so a car on one road never reads a road that crosses it
 * at a right angle. tunnel.test.ts checks this at a crossing. Two roads that run alongside each other at different heights
 * are NOT told apart by plan position alone. A caller that knows the car's height passes it as a hint: among the aligned
 * lanes within OVERPASS_TIE_METERS of the nearest one, the lookup then takes the lane whose surface height at the query is
 * closest to the hint.
 * Lanes further away are never chosen, so a hint cannot pull a car onto a road metres away. Without a hint the nearest
 * aligned lane is taken, as before. The state helpers (standOnRoad, slopeAccelerationUnder) pass the car's height.
 */
import type { LaneGraph, LanePath } from '../traffic/laneGraph';
import { forwardFromYaw } from '../core/coordinates';
import type { VehicleState } from '../core/types';
import { TERRAIN_CONFIG } from '../config/terrainConfig';
import { NETWORK_ROAD_HALF_WIDTH_METERS } from '../config/roadConfig';

/** Road height and grade under a point. */
export interface RoadSurface {
  /** Height of the road surface, metres. */
  readonly heightMeters: number;
  /** Rise over run along the car's direction of travel. Positive uphill. */
  readonly grade: number;
}

export interface RoadElevation {
  /** True when every lane sample is at height zero. Lookups then return null without searching. */
  readonly isFlat: boolean;
  /**
   * Surface under (x, z) for a car with the given yaw. Yaw uses the simulation convention (forward = sin, cos). Null when
   * no road is within reach, or when the graph is flat (nothing to follow). Callers then keep the height they have.
   * `hintHeightMeters` is the car's current height. It only breaks ties between aligned roads within OVERPASS_TIE_METERS.
   */
  surfaceAt(x: number, z: number, yaw: number, hintHeightMeters?: number): RoadSurface | null;
}

/** Grid cell size, metres. Roads are about 15 m wide, so a cell holds a few lanes. */
const CELL_METERS = 25;
/** A point further than this from every lane sees no road: height zero, grade zero. */
const SEARCH_METERS = 30;
/**
 * A lane this close in plan is the road the car is on: within the road's half-width of the lane centreline. A lane further
 * away is taken only when its height agrees with the car's height.
 */
/**
 * Reach of the lane search, metres. It stays at the city street's half-width for every road: a wider highway lane must not
 * count as in reach of a car above it (a car on the cross street over the tunnel, 9 m from the highway, is not on the highway).
 */
const ROAD_REACH_METERS = NETWORK_ROAD_HALF_WIDTH_METERS;
/** A lane counts as aligned with the car when the cosine of the heading difference is above this (about 60 degrees). */
const ALIGNED_COSINE = 0.5;
/**
 * Aligned lanes within this many metres of the nearest aligned lane are candidates for a height hint (an overpass deck
 * and the road under it can share a plan position). A lane further away is never chosen by height.
 */
export const OVERPASS_TIE_METERS = 3;
/**
 * The hint only overrides the nearest lane when that lane is this far from the car's height. Ordinary road following
 * (junction connectors, neighbouring lanes a few centimetres apart) is therefore unchanged.
 */
export const OVERPASS_HEIGHT_TOLERANCE_METERS = 1;

interface Entry {
  readonly lane: LanePath;
  /** Index of the sample within lane.points. */
  readonly index: number;
}

interface Candidate {
  readonly distanceSquared: number;
  readonly entry: Entry;
  readonly cosine: number;
  /** Height of the lane sample, metres. Used only to break ties with a hint. */
  readonly heightMeters: number;
}

function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function cellOf(value: number): number {
  return Math.floor(value / CELL_METERS);
}

/** Builds the height lookup for a lane graph. Cheap to call once per world; the result is read-only. */
export function buildRoadElevation(graph: LaneGraph): RoadElevation {
  const grid = new Map<string, Entry[]>();
  let flat = true;
  let period: number | undefined;

  for (const lane of graph.lanes) {
    if (lane.periodMeters !== undefined) period = lane.periodMeters;
    for (let index = 0; index < lane.points.length; index += 1) {
      const point = lane.points[index];
      if (!point) continue;
      if (point.y !== 0) flat = false;
      const key = cellKey(cellOf(point.x), cellOf(point.z));
      const bucket = grid.get(key);
      const entry: Entry = { lane, index };
      if (bucket) bucket.push(entry);
      else grid.set(key, [entry]);
    }
  }

  if (flat) {
    return { isFlat: true, surfaceAt: () => null };
  }

  // Offsets of the wrap images to try. A finite graph has one image, the point itself.
  const offsets: number[] = period === undefined ? [0] : [-period, 0, period];

  function search(qx: number, qz: number, forward: { x: number; z: number }, hint: number | undefined): Candidate | null {
    // With a hint, a lane further than ROAD_REACH_METERS away must agree with the car's height to be used.
    const fits = (candidate: Candidate): boolean =>
      hint === undefined ||
      Math.abs(candidate.heightMeters - hint) <= OVERPASS_HEIGHT_TOLERANCE_METERS ||
      Math.sqrt(candidate.distanceSquared) <= ROAD_REACH_METERS;
    // A car is not lifted onto a road above it when the road at its own height is in reach. The tunnel floor is 12 m under
    // the cross street over it, and a car turned in a tunnel node stays on the floor. A lane below the car is still read,
    // so a car drives off a deck and comes down. With no road at the car's height in reach (a single climbing road whose
    // hint lags), the lane found is used as before.
    const lifts = (candidate: Candidate): boolean =>
      hint !== undefined && candidate.heightMeters - hint > OVERPASS_HEIGHT_TOLERANCE_METERS;
    let levelMatch: Candidate | null = null;
    let best: Candidate | null = null;
    const aligned: Candidate[] = [];
    const cx0 = cellOf(qx - SEARCH_METERS);
    const cx1 = cellOf(qx + SEARCH_METERS);
    const cz0 = cellOf(qz - SEARCH_METERS);
    const cz1 = cellOf(qz + SEARCH_METERS);
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const bucket = grid.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const entry of bucket) {
          const point = entry.lane.points[entry.index];
          const heading = entry.lane.headings[entry.index] ?? 0;
          if (!point) continue;
          const dx = point.x - qx;
          const dz = point.z - qz;
          const distanceSquared = dx * dx + dz * dz;
          if (distanceSquared > SEARCH_METERS * SEARCH_METERS) continue;
          const cosine = Math.sin(heading) * forward.x + Math.cos(heading) * forward.z;
          const candidate: Candidate = { distanceSquared, entry, cosine, heightMeters: point.y };
          if (!best || distanceSquared < best.distanceSquared) best = candidate;
          if (cosine > ALIGNED_COSINE) aligned.push(candidate);
          if (hint !== undefined && Math.abs(point.y - hint) <= OVERPASS_HEIGHT_TOLERANCE_METERS && distanceSquared <= ROAD_REACH_METERS * ROAD_REACH_METERS && (!levelMatch || distanceSquared < levelMatch.distanceSquared)) {
            levelMatch = candidate;
          }
        }
      }
    }
    // A car on a road has an aligned lane within a few metres. Without one (the car is rotated more than about 60 degrees off
    // every lane, for example at the edge of a road it is sliding across), the nearest lane of any heading is used instead.
    // A car that is not aligned with any road keeps the road at its own height, when that road is in reach. Otherwise a
    // car spun past the aligned cone, while still on a deck, is read as the tunnel floor beneath it. A car aligned with a
    // lower road (driving along it) still comes down, and so does a car that has left the deck (no level match in reach).
    const settle = (candidate: Candidate | null): Candidate | null => {
      if (!candidate) return candidate;
      if (levelMatch && lifts(candidate)) return levelMatch;
      const below = hint !== undefined && hint - candidate.heightMeters > OVERPASS_HEIGHT_TOLERANCE_METERS;
      const unaligned = candidate.cosine <= ALIGNED_COSINE;
      return below && unaligned && levelMatch ? levelMatch : candidate;
    };
    if (aligned.length === 0) return settle(best && fits(best) ? best : null);
    let nearest = aligned[0] as Candidate;
    for (const candidate of aligned) if (preferAligned(candidate, nearest, qx, qz)) nearest = candidate;
    // A car is never handed a road far away in plan at another height (a tunnel floor 22 m off, say): it keeps its height.
    if (!fits(nearest)) return null;
    if (hint === undefined || Math.abs(nearest.heightMeters - hint) <= OVERPASS_HEIGHT_TOLERANCE_METERS) return nearest;
    // The nearest lane is clearly not at the car's height. Among the aligned lanes within reach, one lane at a time (its
    // nearest sample), take the one closest to the hint. Samples of the same lane never compete with each other.
    const reach = Math.sqrt(nearest.distanceSquared) + OVERPASS_TIE_METERS;
    const nearestOfLane = new Map<string, Candidate>();
    for (const candidate of aligned) {
      if (Math.sqrt(candidate.distanceSquared) > reach) continue;
      const laneId = candidate.entry.lane.id;
      const current = nearestOfLane.get(laneId);
      if (!current || candidate.distanceSquared < current.distanceSquared) nearestOfLane.set(laneId, candidate);
    }
    // Each lane is compared at the query, by the height its surface gives there. Its nearest sample can be half a grade step
    // away from that surface, and a port sample of a neighbouring connector can match the hint as well as the lane itself.
    const heightAtQuery = (candidate: Candidate): number => surfaceOnLane(candidate, qx, qz)?.heightMeters ?? candidate.heightMeters;
    let pick = nearest;
    let pickGap = Math.abs(heightAtQuery(nearest) - hint);
    for (const candidate of nearestOfLane.values()) {
      const gap = Math.abs(heightAtQuery(candidate) - hint);
      if (gap < pickGap) {
        pick = candidate;
        pickGap = gap;
      }
    }
    return settle(pick);
  }

  return {
    isFlat: false,
    surfaceAt(x, z, yaw, hintHeightMeters) {
      const forward = forwardFromYaw(yaw);
      let chosen: Candidate | null = null;
      let image = { x, z };
      for (const ox of offsets) {
        for (const oz of offsets) {
          const qx = x + ox;
          const qz = z + oz;
          const found = search(qx, qz, forward, hintHeightMeters);
          if (found && (!chosen || preferred(found, chosen))) {
            chosen = found;
            image = { x: qx, z: qz };
          }
        }
      }
      if (!chosen) return null;
      return surfaceOnLane(chosen, image.x, image.z);
    },
  };
}

/**
 * Squared distances this close are a tie. Two lanes that share a port point (a junction connector's end and the street's first
 * sample) are exactly equal in plan. The choice between them used to fall to whichever came first in the grid.
 */
const TIE_DISTANCE_SQUARED = 1e-8;

/**
 * True when the query projects strictly inside a lane segment that touches this sample. A connector's end sample has one
 * segment, and a query past the port projects beyond its end, so it is not inside. The street's first segment is inside.
 */
function projectsInside(entry: Entry, qx: number, qz: number): boolean {
  const { lane, index } = entry;
  for (const a of [index - 1, index]) {
    const pa = lane.points[a];
    const pb = lane.points[a + 1];
    if (!pa || !pb) continue;
    const vx = pb.x - pa.x;
    const vz = pb.z - pa.z;
    const lengthSquared = vx * vx + vz * vz;
    if (lengthSquared <= 0) continue;
    const t = ((qx - pa.x) * vx + (qz - pa.z) * vz) / lengthSquared;
    if (t > 0 && t < 1) return true;
  }
  return false;
}

/**
 * Nearest-aligned choice. A strictly nearer candidate wins. At a tie, a candidate the query projects inside beats one it
 * projects past, so a car just past a shared port reads the street's rising surface, not the port's flat height.
 */
function preferAligned(a: Candidate, b: Candidate, qx: number, qz: number): boolean {
  if (a.distanceSquared < b.distanceSquared - TIE_DISTANCE_SQUARED) return true;
  if (a.distanceSquared > b.distanceSquared + TIE_DISTANCE_SQUARED) return false;
  return projectsInside(a.entry, qx, qz) && !projectsInside(b.entry, qx, qz);
}

/** A candidate is preferred when it is aligned and the other is not, otherwise the nearer one. */
function preferred(a: Candidate, b: Candidate): boolean {
  const aAligned = a.cosine > ALIGNED_COSINE;
  const bAligned = b.cosine > ALIGNED_COSINE;
  if (aAligned !== bAligned) return aAligned;
  return a.distanceSquared < b.distanceSquared;
}

/** Interpolates height and grade on the lane segment nearest to (qx, qz). */
function surfaceOnLane(candidate: Candidate, qx: number, qz: number): RoadSurface | null {
  const { lane, index } = candidate.entry;
  const sign = candidate.cosine >= 0 ? 1 : -1;
  // Pick the segment on either side of the nearest sample that the query projects onto more closely.
  let bestSegment: { a: number; b: number; t: number; distanceSquared: number } | null = null;
  for (const a of [index - 1, index]) {
    const b = a + 1;
    if (a < 0 || b >= lane.points.length) continue;
    const pa = lane.points[a];
    const pb = lane.points[b];
    if (!pa || !pb) continue;
    const vx = pb.x - pa.x;
    const vz = pb.z - pa.z;
    const lengthSquared = vx * vx + vz * vz;
    const t = lengthSquared > 0 ? Math.min(1, Math.max(0, ((qx - pa.x) * vx + (qz - pa.z) * vz) / lengthSquared)) : 0;
    const px = pa.x + vx * t - qx;
    const pz = pa.z + vz * t - qz;
    const distanceSquared = px * px + pz * pz;
    if (!bestSegment || distanceSquared < bestSegment.distanceSquared) bestSegment = { a, b, t, distanceSquared };
  }
  if (!bestSegment) {
    // A single-sample lane has no segment. Its own height is the surface.
    const only = lane.points[index];
    return { heightMeters: only?.y ?? 0, grade: 0 };
  }
  const pa = lane.points[bestSegment.a];
  const pb = lane.points[bestSegment.b];
  if (!pa || !pb) return null;
  const run = (lane.s[bestSegment.b] ?? 0) - (lane.s[bestSegment.a] ?? 0);
  const rise = pb.y - pa.y;
  return {
    heightMeters: pa.y + rise * bestSegment.t,
    grade: run > 0 ? (rise / run) * sign : 0,
  };
}

const elevationCache = new WeakMap<LaneGraph, RoadElevation>();

/** The height lookup for a lane graph, built once and shared by every host that uses that graph. */
export function roadElevationFor(graph: LaneGraph): RoadElevation {
  const cached = elevationCache.get(graph);
  if (cached) return cached;
  const built = buildRoadElevation(graph);
  elevationCache.set(graph, built);
  return built;
}

/**
 * The slope acceleration under a car, m/s^2, in its direction of travel: gravity times the grade. This is the value
 * stepVehicle takes. Positive uphill, so it slows a climb. Zero when there is no road to read.
 */
export function slopeAccelerationUnder(state: VehicleState, elevation: RoadElevation | null): number {
  if (!elevation) return 0;
  const grade = elevation.surfaceAt(state.position.x, state.position.z, state.yaw, state.position.y)?.grade ?? 0;
  return TERRAIN_CONFIG.gravityMps2 * grade;
}

/** The car with its height set to the road under it. Leaves the height alone when there is no road to follow. */
export function standOnRoad(state: VehicleState, elevation: RoadElevation | null): VehicleState {
  if (!elevation) return state;
  const surface = elevation.surfaceAt(state.position.x, state.position.z, state.yaw, state.position.y);
  if (!surface) return state;
  return { ...state, position: { ...state.position, y: surface.heightMeters } };
}
