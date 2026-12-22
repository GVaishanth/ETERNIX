/*
 * The supports of the two launch lips (launchLip.ts): a concrete deck slab under each lip, in the embankment fill over the
 * cut. No piers: they would stand inside the tunnel bore. The structure is styled as an unfinished road: unpainted
 * concrete, and rebar stubs left standing at the lip's far end, where the work stopped. It is visual only. Roads and
 * physics do not read it.
 *
 * Built per streamed chunk, in canonical coordinates, the same way as the tunnel walk (tunnelWalkForChunk): a piece belongs
 * to the chunk that owns its midpoint.
 */
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { NETWORK_PROFILE } from '../roadBuilders';
import type { MeshBuffers } from '../roadMeshData';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { CITY_HIGHWAY_ROW, nodeHeightMeters, nodeZ } from './cityLayout';
import { LAUNCH_LIP_LENGTH_METERS, type LaunchLipSide, launchLipHeightMeters, launchLipNode, launchLipSpan } from './launchLip';

/** The slab's top sits this far below the road surface, metres, so the asphalt is not cut by it. */
const SLAB_TOP_BELOW_ROAD_METERS = 0.2;
/** The slab's underside sits this far below the road surface, metres: a 1.4 m thick slab. */
const SLAB_BOTTOM_BELOW_ROAD_METERS = 1.6;
/** The slab is this far wider than the road on each side, metres. */
const SLAB_MARGIN_METERS = 1.8;
/** The slab is cut into strips this long, so a strip has one owner chunk. */
const SLAB_STRIP_METERS = 10;
/** Rebar stubs left standing at the far end: their height above the slab's top, metres, and their square section. */
const REBAR_HEIGHT_METERS = 1.8;
const REBAR_HALF_METERS = 0.07;
/** Where the rebar stubs stand across the slab's far end: offsets from the centre line, metres, from the slab's edge in. */
const REBAR_INSETS_METERS = [0.5, 2.0] as const;
/** The stubs stand this far in from the slab's far end, metres. */
const REBAR_INSET_FROM_END_METERS = 0.6;

/** Half the slab's width, metres: the road's boundary plus the margin. */
function slabHalfWidth(): number {
  return NETWORK_PROFILE.boundaryHalfWidthMeters + SLAB_MARGIN_METERS;
}

interface Builder {
  positions: number[];
  normals: number[];
  indices: number[];
}

function emptyBuilder(): Builder {
  return { positions: [], normals: [], indices: [] };
}

type Vec = [number, number, number];

/** One planar quad, its normal flipped to face away from the box's centre. */
function pushQuad(b: Builder, p: [Vec, Vec, Vec, Vec], centre: Vec): void {
  const [p0, p1, p2, p3] = p;
  const e1: Vec = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const e2: Vec = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
  let n: Vec = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  n = [n[0] / len, n[1] / len, n[2] / len];
  const cx = (p0[0] + p1[0] + p2[0] + p3[0]) / 4 - centre[0];
  const cy = (p0[1] + p1[1] + p2[1] + p3[1]) / 4 - centre[1];
  const cz = (p0[2] + p1[2] + p2[2] + p3[2]) / 4 - centre[2];
  const order: Vec[] = n[0] * cx + n[1] * cy + n[2] * cz < 0 ? [p0, p3, p2, p1] : [p0, p1, p2, p3];
  if (n[0] * cx + n[1] * cy + n[2] * cz < 0) n = [-n[0], -n[1], -n[2]];
  const first = b.positions.length / 3;
  for (const v of order) {
    b.positions.push(v[0], v[1], v[2]);
    b.normals.push(n[0], n[1], n[2]);
  }
  b.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
}

/**
 * A closed box with sloped top and bottom, from xLo to xHi, spanning z0 to z1. The top is topLo at xLo and topHi at xHi;
 * the underside is botLo and botHi. Each face is kept, so the box is closed on its own.
 */
function addSlopedBox(b: Builder, xLo: number, xHi: number, topLo: number, topHi: number, botLo: number, botHi: number, z0: number, z1: number): void {
  const A0: Vec = [xLo, botLo, z0];
  const A1: Vec = [xLo, botLo, z1];
  const A2: Vec = [xLo, topLo, z1];
  const A3: Vec = [xLo, topLo, z0];
  const B0: Vec = [xHi, botHi, z0];
  const B1: Vec = [xHi, botHi, z1];
  const B2: Vec = [xHi, topHi, z1];
  const B3: Vec = [xHi, topHi, z0];
  const centre: Vec = [(xLo + xHi) / 2, (topLo + topHi + botLo + botHi) / 4, (z0 + z1) / 2];
  pushQuad(b, [A3, A2, B2, B3], centre);
  pushQuad(b, [A0, B0, B1, A1], centre);
  pushQuad(b, [A1, B1, B2, A2], centre);
  pushQuad(b, [A0, A3, B3, B0], centre);
  pushQuad(b, [A0, A1, A2, A3], centre);
  pushQuad(b, [B0, B3, B2, B1], centre);
}

function finish(b: Builder): MeshBuffers | null {
  if (b.indices.length === 0) return null;
  return {
    positions: new Float32Array(b.positions),
    normals: new Float32Array(b.normals),
    indices: new Uint32Array(b.indices),
    vertexCount: b.positions.length / 3,
    triangleCount: b.indices.length / 3,
  };
}

/** The supports' buffers: unpainted concrete (the slab), and the rebar stubs. */
export interface LaunchSupportMeshes {
  concrete: MeshBuffers | null;
  rebar: MeshBuffers | null;
}

const SIDES: readonly LaunchLipSide[] = ['west', 'east'];

/**
 * Builds the supports of both lips. `keep` decides whether a piece belongs to the caller: it gets the piece's midpoint in
 * canonical x and z.
 */
function buildSupports(keep: (x: number, z: number) => boolean): LaunchSupportMeshes {
  const concrete = emptyBuilder();
  const rebar = emptyBuilder();
  const zc = nodeZ(CITY_HIGHWAY_ROW);
  const halfWidth = NETWORK_PROFILE.boundaryHalfWidthMeters;
  const slabHalf = slabHalfWidth();
  const length = LAUNCH_LIP_LENGTH_METERS;
  for (const side of SIDES) {
    const { near, dir } = launchLipSpan(side, halfWidth);
    const base = nodeHeightMeters(launchLipNode(side), CITY_HIGHWAY_ROW);
    const roadAt = (s: number): number => launchLipHeightMeters(base, s);
    const xAt = (s: number): number => near + dir * s;
    const topAt = (s: number): number => roadAt(s) - SLAB_TOP_BELOW_ROAD_METERS;
    const botAt = (s: number): number => roadAt(s) - SLAB_BOTTOM_BELOW_ROAD_METERS;

    // The deck slab, in strips along the lip. Each strip is a sloped box that follows the grade.
    const strips = Math.max(1, Math.round(length / SLAB_STRIP_METERS));
    const step = length / strips;
    for (let k = 0; k < strips; k += 1) {
      const sLo = k * step;
      const sHi = sLo + step;
      const xMid = xAt((sLo + sHi) / 2);
      if (!keep(xMid, zc)) continue;
      // The strip's ends in ascending x: for the east lip that is the near end; for the west lip, the far end.
      const sLoX = dir > 0 ? sLo : sHi;
      const sHiX = dir > 0 ? sHi : sLo;
      addSlopedBox(concrete, xAt(sLoX), xAt(sHiX), topAt(sLoX), topAt(sHiX), botAt(sLoX), botAt(sHiX), zc - slabHalf, zc + slabHalf);
    }

    // The rebar stubs at the far end: left standing where the slab stops, outside the road.
    // The stubs stand a little in from the slab's far end, so the unfinished end stays within the slab.
    const xFar = xAt(length) - dir * REBAR_INSET_FROM_END_METERS;
    const topFar = topAt(length);
    for (const sign of [-1, 1]) {
      for (const inset of REBAR_INSETS_METERS) {
        const z = zc + sign * (slabHalf - inset);
        if (!keep(xFar, z)) continue;
        addSlopedBox(rebar, xFar - REBAR_HALF_METERS, xFar + REBAR_HALF_METERS, topFar + REBAR_HEIGHT_METERS, topFar + REBAR_HEIGHT_METERS, topFar, topFar, z - REBAR_HALF_METERS, z + REBAR_HALF_METERS);
      }
    }
  }
  return { concrete: finish(concrete), rebar: finish(rebar) };
}

const chunkCache = new Map<string, LaunchSupportMeshes>();

/** The supports for canonical chunk (kx, kz): the pieces whose midpoint the chunk owns. Null buffers draw nothing. */
export function launchSupportForChunk(kx: number, kz: number): LaunchSupportMeshes {
  const key = `${kx},${kz}`;
  const cached = chunkCache.get(key);
  if (cached) return cached;
  const built = buildSupports((x, z) => {
    const owner = chunkOfPoint(x, z, WORLD_STREAMING_CONFIG.chunkSizeMeters);
    return owner.kx === kx && owner.kz === kz;
  });
  chunkCache.set(key, built);
  return built;
}

let wholeSupports: LaunchSupportMeshes | undefined;

/** The supports of both lips, for a city that is not streamed. */
export function launchSupportWhole(): LaunchSupportMeshes {
  if (!wholeSupports) wholeSupports = buildSupports(() => true);
  return wholeSupports;
}
