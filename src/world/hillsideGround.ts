/*
 * The ground under the hillside. One function gives the height of the ground at any plan point. The terrain mesh, the
 * street lamps, and the pine trees all read it, so they stand on the same surface.
 *
 * The ground is the natural slope (bilinear through the node heights of each cell) with the roads carved in. Near a road
 * the ground is pulled down to the road's height, minus a small clearance, so asphalt never sits below the ground. The
 * carve is full within the road's boundary, and blends back to the natural slope over a short ramp. Where the natural
 * slope is already at the road height, the carve changes nothing. The flat city (every height zero) is unchanged.
 *
 * Pure: no Three.js. Points are in base coordinates. On a looping network, a point is wrapped into the base period, and
 * roads one period away are checked too, so the seam is seamless.
 */
import { NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../config/roadConfig';
import { WORLD_WRAP_CONFIG } from '../config/worldWrapConfig';
import { NETWORK_PROFILE } from './roadBuilders';
import { CITY_HIGHWAY_ROW, CITY_NODE_SPACING_METERS, TUNNEL_FIRST_NODE, TUNNEL_FLOOR_METERS, TUNNEL_LAST_NODE, nodeHeightMeters, nodeX, nodeZ, terrainNodeHeightMeters } from './city/cityLayout';
import { LAUNCH_LIP_LENGTH_METERS, type LaunchLipSide, launchLipHeightMeters, launchLipNode, launchLipSpan } from './city/launchLip';
import { pondGroundAt } from './city/pondLayout';
import { wrapToBase } from './wrap/worldWrap';
import type { RoadNetwork } from './roadTypes';

export interface HillsideGround {
  /** Ground height under the plan point (x, z), metres. */
  heightAt(x: number, z: number): number;
  /** Plan distance from (x, z) to the nearest road centreline or junction pad, metres. Infinity when none is in reach. */
  roadDistanceAt(x: number, z: number): number;
}

/**
 * The ground sits this far below a road's surface, at every height. A constant gap: at zero it would meet the asphalt at
 * the same height, and the two surfaces would flicker where they overlap.
 */
export const GROUND_CLEARANCE_METERS = 0.1;
/** Full carve within this distance of a road: its boundary, which covers the shoulder. */
const CARVE_FULL_METERS = NETWORK_BOUNDARY_HALF_WIDTH_METERS;
/** The carve fades to the natural slope over this distance beyond the boundary. */
const CARVE_RAMP_METERS = 10;
/** Beyond this distance from every road, the ground is the natural slope. */
export const GROUND_REACH_METERS = CARVE_FULL_METERS + CARVE_RAMP_METERS;

/**
 * A terrace on one side of a road (Edge.terraceSide). Beyond the carve's full width, the ground falls over TERRACE_DROP_RUN
 * metres to a shelf TERRACE_DROP_METERS below the road's surface, runs flat for TERRACE_SHELF_RUN metres, then rises back to
 * the natural slope by the reach. The run is 16.2 m from the centreline, so the rise back has 4 m. Used on the north ramp's
 * east side, where the mountain would otherwise cut a shallow slot into the ramp.
 */
export const TERRACE_DROP_METERS = 2;
const TERRACE_DROP_RUN_METERS = 3;
const TERRACE_SHELF_RUN_METERS = 3;
/**
 * The terrace fades in along the street: it is zero within TERRACE_FADE_START_METERS of either end, and full beyond
 * TERRACE_FADE_END_METERS. Near an end the junction pad's carve takes over, so the fade keeps the two surfaces level there.
 */
const TERRACE_FADE_START_METERS = 30;
const TERRACE_FADE_END_METERS = 45;

const BUCKET_METERS = 25;
const BUCKET_SPAN = Math.ceil((GROUND_REACH_METERS + 25) / BUCKET_METERS);

/** Ground for a network with no hillside and no roads to carve. Used by flat fixtures and tests. */
export const FLAT_GROUND: HillsideGround = {
  heightAt: () => 0,
  roadDistanceAt: () => Infinity,
};

interface Edge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ay: number;
  by: number;
  /** Half the asphalt width of the street: a point within it is on the street's asphalt. */
  halfWidth: number;
  /** How much wider this street's boundary is than a city street's (zero for a city street). The carve starts from there. */
  widen: number;
  /** The side on which the ground is a terrace (see Segment.terraceSide), or null for no terrace. */
  terraceSide: 1 | -1 | null;
  /** Distance along the street's centreline at the edge's start and end, and the centreline's total length, metres. */
  sStart: number;
  sEnd: number;
  sTotal: number;
}

interface Pad {
  x: number;
  z: number;
  half: number;
  y: number;
  /** As Edge.widen, for a junction pad: the pad's half-size less a city pad's. */
  widen: number;
}

interface Nearest {
  distance: number;
  /**
   * The distance the carve uses: the distance less the road's extra width (Edge.widen), so every road is carved by the same
   * profile measured from its own boundary. Equal to `distance` for a city street.
   */
  carveDistance: number;
  y: number;
  /** The lowest height of any asphalt that covers the point (a street within its half-width, or inside a pad). Null if none covers it. */
  coverY: number | null;
  /** The terrace's strength at the point (0 to 1): zero when the nearest road has no terrace on this side. */
  terraceWeight: number;
}

/** The side of a street on which a point lies: +1 east or north, -1 west or south, measured across the street. */
function sideAcross(edge: Edge, offsetX: number, offsetZ: number): 1 | -1 {
  const alongZ = Math.abs(edge.bz - edge.az) >= Math.abs(edge.bx - edge.ax);
  const across = alongZ ? offsetX : offsetZ;
  return across >= 0 ? 1 : -1;
}

/** The terrace's strength at distance s along a street of total length `total`: a fade from each end. */
function terraceFadeAt(s: number, total: number): number {
  return smoothstep(TERRACE_FADE_START_METERS, TERRACE_FADE_END_METERS, Math.min(s, total - s));
}

/**
 * The ground on a terraced side, at carve distance c from the centreline (c above the carve's full width). The ground
 * drops from the carve's edge to the shelf, runs flat, then rises to the natural slope at the reach.
 */
function terraceGroundMeters(c: number, roadY: number, natural: number): number {
  const top = roadY - GROUND_CLEARANCE_METERS;
  const shelf = roadY - TERRACE_DROP_METERS;
  const dropEnd = CARVE_FULL_METERS + TERRACE_DROP_RUN_METERS;
  const shelfEnd = dropEnd + TERRACE_SHELF_RUN_METERS;
  if (c <= dropEnd) return top + (shelf - top) * ((c - CARVE_FULL_METERS) / TERRACE_DROP_RUN_METERS);
  if (c <= shelfEnd) return shelf;
  return shelf + (natural - shelf) * smoothstep(shelfEnd, GROUND_REACH_METERS, c);
}

const cache = new WeakMap<RoadNetwork, HillsideGround>();

/** The ground for a network, built once and shared by everything that reads it. */
export function hillsideGroundFor(network: RoadNetwork): HillsideGround {
  const cached = cache.get(network);
  if (cached) return cached;
  const built = buildGround(network);
  cache.set(network, built);
  return built;
}

/*
 * A bucket's key is one number, so a lookup builds no string. The stride is 2^20: bucket indices in this world are far
 * smaller than half of that, so each (bx, bz) pair has its own key.
 */
const BUCKET_KEY_STRIDE = 1 << 20;

function bucketKey(bx: number, bz: number): number {
  return bx * BUCKET_KEY_STRIDE + bz;
}

function bucketOf(value: number): number {
  return Math.floor(value / BUCKET_METERS);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Natural slope: bilinear through the terrain heights of the cell that holds (x, z). Node (i, j) is at (i - 2, j - 2) * 200.
 * The terrain is the roof over the tunnel, so the mountain is above the tunnel road there.
 */
function naturalGround(x: number, z: number): number {
  // The pond (Division 3) is a raised bed inside its own footprint; it replaces the slope there.
  const pond = pondGroundAt(x, z);
  if (pond !== null) return pond;
  const spacing = CITY_NODE_SPACING_METERS;
  const i = Math.floor(x / spacing) + 2;
  const j = Math.floor(z / spacing) + 2;
  const u = x / spacing - (i - 2);
  const v = z / spacing - (j - 2);
  const h00 = terrainNodeHeightMeters(i, j);
  const h10 = terrainNodeHeightMeters(i + 1, j);
  const h01 = terrainNodeHeightMeters(i, j + 1);
  const h11 = terrainNodeHeightMeters(i + 1, j + 1);
  return h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v;
}

/**
 * Half-width of the launch cut, metres: the highway's centreline to the cut's wall. The road is 7.2 m to its guardrail, so
 * the wall sits about 4.8 m outside it.
 */
export const LAUNCH_CUT_HALF_WIDTH_METERS = 12;

/** The two launch sides, for the cut and the embankments. */
const LAUNCH_SIDE_LIST: readonly LaunchLipSide[] = ['west', 'east'];

/**
 * The launch cuts: the strips of rock over the arch, one at each portal, from the portal to the lip's start, across the
 * highway's width. The rock there is removed to the tunnel floor, so a flight off a lip comes down into the open cut, onto
 * the tunnel road. The rest of the bore keeps its rock roof.
 */
export function inLaunchCut(x: number, z: number): boolean {
  if (Math.abs(z - nodeZ(CITY_HIGHWAY_ROW)) > LAUNCH_CUT_HALF_WIDTH_METERS) return false;
  const halfWidth = NETWORK_PROFILE.boundaryHalfWidthMeters;
  const westPortal = nodeX(TUNNEL_FIRST_NODE);
  const eastPortal = nodeX(TUNNEL_LAST_NODE);
  const westStart = launchLipSpan('west', halfWidth).near;
  const eastStart = launchLipSpan('east', halfWidth).near;
  return (x >= westPortal && x <= westStart) || (x >= eastStart && x <= eastPortal);
}

/** Half-width of the lip's embankment at full height, metres: the road's width, with the guardrail's margin. */
const LAUNCH_EMBANKMENT_FULL_HALF_WIDTH_METERS = 7.5;

/**
 * The embankment that carries a launch lip over the open cut: the ground rises to the lip's height along the lip, and
 * falls to the cut floor at the cut's walls. Null outside both lips. Its top is the road's height, so a flight off a lip
 * ends on the embankment or on the highway past the portal, never on a surface that is not in the road network.
 */
export function launchEmbankmentMeters(x: number, z: number): number | null {
  const halfWidth = NETWORK_PROFILE.boundaryHalfWidthMeters;
  for (const side of LAUNCH_SIDE_LIST) {
    const { near, dir } = launchLipSpan(side, halfWidth);
    const along = (x - near) * dir;
    if (along < 0 || along > LAUNCH_LIP_LENGTH_METERS) continue;
    const top = launchLipHeightMeters(nodeHeightMeters(launchLipNode(side), CITY_HIGHWAY_ROW), along);
    const off = Math.abs(z - nodeZ(CITY_HIGHWAY_ROW));
    const full = LAUNCH_EMBANKMENT_FULL_HALF_WIDTH_METERS;
    const weight = off <= full ? 1 : off >= LAUNCH_CUT_HALF_WIDTH_METERS ? 0 : 1 - (off - full) / (LAUNCH_CUT_HALF_WIDTH_METERS - full);
    return TUNNEL_FLOOR_METERS + (top - TUNNEL_FLOOR_METERS) * weight;
  }
  return null;
}

function buildGround(network: RoadNetwork): HillsideGround {
  const edgeBuckets = new Map<number, Edge[]>();
  const padBuckets = new Map<number, Pad[]>();

  for (const segment of network.segments) {
    // A tunnel road is under the mountain: its asphalt must not pull the ground down to it.
    if (segment.underground) continue;
    if (segment.kind === 'junction' && segment.junction) {
      const c = segment.junction.centre;
      const pad: Pad = {
        x: c.x,
        z: c.z,
        half: segment.junction.halfSizeMeters,
        y: c.y,
        widen: segment.junction.halfSizeMeters - NETWORK_BOUNDARY_HALF_WIDTH_METERS,
      };
      const key = bucketKey(bucketOf(c.x), bucketOf(c.z));
      const bucket = padBuckets.get(key);
      if (bucket) bucket.push(pad);
      else padBuckets.set(key, [pad]);
      continue;
    }
    const points = segment.centerline?.points;
    if (!points) continue;
    // Distance along the centreline at each point, so a terrace can fade in from the street's ends.
    const along: number[] = [0];
    for (let k = 1; k < points.length; k += 1) {
      const a = points[k - 1];
      const b = points[k];
      along.push((along[k - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.z - a.z) : 0));
    }
    const sTotal = along[along.length - 1] ?? 0;
    for (let k = 1; k < points.length; k += 1) {
      const a = points[k - 1];
      const b = points[k];
      if (!a || !b) continue;
      const edge: Edge = {
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        ay: a.y,
        by: b.y,
        halfWidth: segment.roadWidthMeters / 2,
        widen: segment.boundaryHalfWidthMeters - NETWORK_BOUNDARY_HALF_WIDTH_METERS,
        terraceSide: segment.terraceSide ?? null,
        sStart: along[k - 1] ?? 0,
        sEnd: along[k] ?? 0,
        sTotal,
      };
      const key = bucketKey(bucketOf((a.x + b.x) / 2), bucketOf((a.z + b.z) / 2));
      const bucket = edgeBuckets.get(key);
      if (bucket) bucket.push(edge);
      else edgeBuckets.set(key, [edge]);
    }
  }

  const period = network.periodMeters ?? null;
  // The base domain is [origin, origin + period), aligned to the lattice. Roads of the loop sit inside it.
  const origin = WORLD_WRAP_CONFIG.baseOriginMeters;
  // A point this close to the base domain's edge also needs the roads one period away.
  const imageMargin = GROUND_REACH_METERS + 25;

  function wrapCoordinate(value: number): number {
    if (period === null) return value;
    return wrapToBase(value, period, origin);
  }

  function imagesOf(value: number): number[] {
    if (period === null) return [value];
    const images = [value];
    if (value < origin + imageMargin) images.push(value + period);
    if (value > origin + period - imageMargin) images.push(value - period);
    return images;
  }

  /** Nearest road to the wrapped point, over the images that can be in reach. Null when no road is in reach. */
  function nearest(x: number, z: number): Nearest | null {
    let best: { distance: number; carve: number; y: number; terraceWeight: number } | null = null;
    let coverY: number | null = null;
    for (const qx of imagesOf(x)) {
      for (const qz of imagesOf(z)) {
        const bx = bucketOf(qx);
        const bz = bucketOf(qz);
        for (let dx = -BUCKET_SPAN; dx <= BUCKET_SPAN; dx += 1) {
          for (let dz = -BUCKET_SPAN; dz <= BUCKET_SPAN; dz += 1) {
            const key = bucketKey(bx + dx, bz + dz);
            for (const edge of edgeBuckets.get(key) ?? []) {
              const ex = edge.bx - edge.ax;
              const ez = edge.bz - edge.az;
              const lengthSquared = ex * ex + ez * ez;
              const t = lengthSquared > 0 ? Math.min(1, Math.max(0, ((qx - edge.ax) * ex + (qz - edge.az) * ez) / lengthSquared)) : 0;
              const px = edge.ax + ex * t - qx;
              const pz = edge.az + ez * t - qz;
              const distance = Math.hypot(px, pz);
              const y = edge.ay + (edge.by - edge.ay) * t;
              const onTerraceSide = edge.terraceSide !== null && sideAcross(edge, -px, -pz) === edge.terraceSide;
              const terraceWeight = onTerraceSide ? terraceFadeAt(edge.sStart + (edge.sEnd - edge.sStart) * t, edge.sTotal) : 0;
              if (!best || distance < best.distance) best = { distance, carve: distance - edge.widen, y, terraceWeight };
              // A micrometre of slack, so an edge point is not lost to floating-point error.
              if (distance <= edge.halfWidth + 1e-6) coverY = coverY === null ? y : Math.min(coverY, y);
            }
            for (const pad of padBuckets.get(key) ?? []) {
              const ox = Math.max(Math.abs(qx - pad.x) - pad.half, 0);
              const oz = Math.max(Math.abs(qz - pad.z) - pad.half, 0);
              const distance = Math.hypot(ox, oz);
              if (!best || distance < best.distance) best = { distance, carve: distance - pad.widen, y: pad.y, terraceWeight: 0 };
              if (distance === 0) coverY = coverY === null ? pad.y : Math.min(coverY, pad.y);
            }
          }
        }
      }
    }
    if (best === null || best.carve >= GROUND_REACH_METERS) return null;
    return { distance: best.distance, carveDistance: best.carve, y: best.y, coverY, terraceWeight: best.terraceWeight };
  }

  return {
    heightAt(x, z) {
      const wx = wrapCoordinate(x);
      const wz = wrapCoordinate(z);
      // The launch cut (finite city only): the rock over the arch is open to the sky, so a flight off the lip clears it.
      if (period === null && inLaunchCut(wx, wz)) return (launchEmbankmentMeters(wx, wz) ?? TUNNEL_FLOOR_METERS) - GROUND_CLEARANCE_METERS;
      const base = naturalGround(wx, wz);
      const near = nearest(wx, wz);
      if (!near) return base;
      // On asphalt, the ground is the lowest asphalt beneath the point, minus the clearance. Off it, the carve blends in
      // from the nearest road.
      if (near.coverY !== null) return near.coverY - GROUND_CLEARANCE_METERS;
      const target = near.y - GROUND_CLEARANCE_METERS;
      const weight = 1 - smoothstep(CARVE_FULL_METERS, GROUND_REACH_METERS, near.carveDistance);
      const carved = base + (target - base) * weight;
      if (near.terraceWeight > 0 && near.carveDistance > CARVE_FULL_METERS) {
        // The terrace replaces the carve by its strength: zero at the ends (the carve), full along the middle.
        const terrace = terraceGroundMeters(near.carveDistance, near.y, base);
        return carved + near.terraceWeight * (terrace - carved);
      }
      return carved;
    },
    roadDistanceAt(x, z) {
      const near = nearest(wrapCoordinate(x), wrapCoordinate(z));
      return near ? near.distance : Infinity;
    },
  };
}
