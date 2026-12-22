/*
 * The tunnel bore (Division 3). The highway tunnel on row CITY_HIGHWAY_ROW runs under the mountain between its two portal
 * nodes. Its bore is a semicircular arch of concrete over the road, with a portal frame at each end, so the tunnel reads as
 * a tunnel from inside and outside.
 *
 * The bore is visual. The road keeps its floor at 0 m, and the terrain is cut over the bore's footprint (tunnelCut) so
 * the arch is open to the sky-less interior and the mountain does not cover it. Roads and physics do not read this module.
 *
 * It is built per streamed chunk, in canonical coordinates, the same way as the terrain and the pond (tunnelBoreForChunk).
 * A strip of the arch belongs to the chunk that owns its midpoint; a portal frame belongs to the chunk that owns its node.
 */
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { CITY_HIGHWAY_ROW, TUNNEL_FIRST_NODE, TUNNEL_FLOOR_METERS, TUNNEL_LAST_NODE, nodeX, nodeZ } from './cityLayout';
import { NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import type { MeshBuffers } from '../roadMeshData';
import { chunkOfPoint } from '../streaming/chunkGrid';

/**
 * The raised walk beside the road, metres wide. It lies just outside the road's drivable boundary, so a car cannot reach
 * it, and it is a footpath for people on foot. It is part of the bore's width.
 */
export const TUNNEL_WALK_WIDTH_METERS = 1.2;
/** The walk stands this high above the tunnel floor (a kerb height), metres. */
export const TUNNEL_WALK_HEIGHT_METERS = 0.5;
/** Bore radius, metres: the road's boundary, the walk beside it, and a little clearance, so the arch clears both. */
export const TUNNEL_BORE_RADIUS_METERS: number = HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + TUNNEL_WALK_WIDTH_METERS + 0.5;
/** The terrain is cut this far beyond the bore's radius, so the arch's outer edge is not buried in the slope. */
export const TUNNEL_CUT_MARGIN_METERS = 1;
/** The portal frame extends this far beyond the bore on each side and above it. */
export const TUNNEL_PORTAL_MARGIN_METERS = 4;
/**
 * Arch segments around the semicircle. Visual only: the flying-car solid (insideTunnelSolid) and the weather test
 * (insideTunnelBore) are analytic circles, so this count changes the drawn curve, not the physics. 48 segments give
 * about 0.4 m per facet on the bore, instead of 0.8 m, so the arch no longer reads as a polygon from inside.
 */
export const ARC_SEGMENTS = 48;
/** Length of one strip of the bore along the tunnel, metres. */
const STRIP_METERS = 5;

/** The bore's span along x and its centre line along z, in canonical (base-domain) coordinates. */
export function tunnelSpan(): { x0: number; x1: number; zc: number } {
  return { x0: nodeX(TUNNEL_FIRST_NODE), x1: nodeX(TUNNEL_LAST_NODE), zc: nodeZ(CITY_HIGHWAY_ROW) };
}

/**
 * Metres beyond each deck end pad that the terrain is left whole. The deck's end pads reach half a street width past their
 * node, so the cut stops this far short of the first and last deck node.
 */
const DECK_RESERVE_METERS = NETWORK_BOUNDARY_HALF_WIDTH_METERS + 2;

/**
 * True for a point inside the terrain cut over the bore: between the portals, and within the bore's radius plus margin.
 * The cut is not made under the mountain road (the deck, from the first interior node to the last, see cityLayout.ts): the
 * mountain is solid there, so the road has ground under it. `extraMetres` widens the cut (the terrain widens it by one grid
 * step, so no triangle reaches into the bore).
 */
/** Half the height of a car, metres: a flight point is solid when the car's body would touch the tunnel's roof. */
const CAR_HALF_HEIGHT_METERS = 0.8;
/** Half the depth of a portal frame along the road, metres (tunnelPortal.ts: FRAME_DEPTH_HALF_METERS). */
const PORTAL_FRAME_HALF_DEPTH_METERS = 1.2;
/** How far the portal frame stands outside the bore, metres (tunnelPortal.ts: light band plus frame thickness). */
const PORTAL_FRAME_OUTSIDE_METERS = 1.45;

/**
 * The solid volume of the tunnel for a flying car (a point is solid when the car's body would touch it). Over the open
 * span, the roof is the bore's crown: R plus the car's half height. At each portal the frame stands a little further out,
 * so the mouth is solid to a larger radius, over the frame's depth. Points outside the span are not solid.
 */
export function insideTunnelSolid(x: number, y: number, z: number): boolean {
  const { x0, x1, zc } = tunnelSpan();
  if (!(x > x0 - PORTAL_FRAME_HALF_DEPTH_METERS && x < x1 + PORTAL_FRAME_HALF_DEPTH_METERS)) return false;
  const atMouth = Math.abs(x - x0) <= PORTAL_FRAME_HALF_DEPTH_METERS || Math.abs(x - x1) <= PORTAL_FRAME_HALF_DEPTH_METERS;
  const radius = TUNNEL_BORE_RADIUS_METERS + CAR_HALF_HEIGHT_METERS + (atMouth ? PORTAL_FRAME_OUTSIDE_METERS : 0);
  const dz = z - zc;
  const dy = y - TUNNEL_FLOOR_METERS;
  return dz * dz + dy * dy < radius * radius;
}

/**
 * True when a point is inside the bore itself: between the tunnel's first and last nodes, and within the bore's circular
 * section (radius TUNNEL_BORE_RADIUS, centred on the floor and the highway's centreline). The open launch cut is above
 * the bore, outside this section, so the sky over the cut is not indoors. Weather uses it: rain is not drawn indoors.
 */
export function insideTunnelBore(x: number, y: number, z: number): boolean {
  const { x0, x1, zc } = tunnelSpan();
  if (!(x > x0 && x < x1)) return false;
  const dz = z - zc;
  const dy = y - TUNNEL_FLOOR_METERS;
  return dz * dz + dy * dy < TUNNEL_BORE_RADIUS_METERS * TUNNEL_BORE_RADIUS_METERS;
}

export function inTunnelCut(x: number, z: number, extraMetres = 0): boolean {
  const { x0, x1, zc } = tunnelSpan();
  if (!(x > x0 && x < x1) || Math.abs(z - zc) >= TUNNEL_BORE_RADIUS_METERS + TUNNEL_CUT_MARGIN_METERS + extraMetres) return false;
  const deckX0 = nodeX(TUNNEL_FIRST_NODE + 1) - DECK_RESERVE_METERS;
  const deckX1 = nodeX(TUNNEL_LAST_NODE - 1) + DECK_RESERVE_METERS;
  return !(x >= deckX0 && x <= deckX1);
}

/** A point on the bore's arch at angle phi (0 = the +z springline, pi/2 = the crown, pi = the -z springline): (z, y). */
export function archPoint(phi: number): { z: number; y: number } {
  const { zc } = tunnelSpan();
  return { z: zc + TUNNEL_BORE_RADIUS_METERS * Math.cos(phi), y: TUNNEL_BORE_RADIUS_METERS * Math.sin(phi) };
}

function owner(x: number, z: number): { kx: number; kz: number } {
  return chunkOfPoint(x, z, WORLD_STREAMING_CONFIG.chunkSizeMeters);
}

export interface Builder {
  positions: number[];
  normals: number[];
  indices: number[];
}

function pushVertex(b: Builder, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  const index = b.positions.length / 3;
  b.positions.push(x, y, z);
  b.normals.push(nx, ny, nz);
  return index;
}

export function finish(b: Builder): MeshBuffers | null {
  if (b.indices.length === 0) return null;
  return {
    positions: new Float32Array(b.positions),
    normals: new Float32Array(b.normals),
    indices: new Uint32Array(b.indices),
    vertexCount: b.positions.length / 3,
    triangleCount: b.indices.length / 3,
  };
}

/** The arch strips whose midpoint the chunk owns. Each strip is a band of quads around the semicircle. */
function addArchStrips(b: Builder, kx: number, kz: number): void {
  const { x0, x1, zc } = tunnelSpan();
  const count = Math.max(1, Math.round((x1 - x0) / STRIP_METERS));
  const step = (x1 - x0) / count;
  for (let s = 0; s < count; s += 1) {
    const xa = x0 + s * step;
    const xb = xa + step;
    const mid = owner((xa + xb) / 2, zc);
    if (mid.kx !== kx || mid.kz !== kz) continue;
    for (let k = 0; k < ARC_SEGMENTS; k += 1) {
      const p0 = archPoint((k / ARC_SEGMENTS) * Math.PI);
      const p1 = archPoint(((k + 1) / ARC_SEGMENTS) * Math.PI);
      // Inward normals: the arch faces the road, so the bore is seen from inside.
      const n0 = { y: -p0.y / TUNNEL_BORE_RADIUS_METERS, z: -(p0.z - zc) / TUNNEL_BORE_RADIUS_METERS };
      const n1 = { y: -p1.y / TUNNEL_BORE_RADIUS_METERS, z: -(p1.z - zc) / TUNNEL_BORE_RADIUS_METERS };
      const a = pushVertex(b, xa, p0.y, p0.z, 0, n0.y, n0.z);
      const bb = pushVertex(b, xb, p0.y, p0.z, 0, n0.y, n0.z);
      const c = pushVertex(b, xb, p1.y, p1.z, 0, n1.y, n1.z);
      const d = pushVertex(b, xa, p1.y, p1.z, 0, n1.y, n1.z);
      // Wound so that cross(b - a, c - a) agrees with the inward normal (Stage 28K). The walk's addBox is unchanged.
      b.indices.push(a, c, bb, a, d, c);
    }
  }
}

const cache = new Map<string, MeshBuffers | null>();

/** The bore's buffers for canonical chunk (kx, kz), or null when the chunk holds none of the bore or its portals. */
export function tunnelBoreForChunk(kx: number, kz: number): MeshBuffers | null {
  const key = `${kx},${kz}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const b: Builder = { positions: [], normals: [], indices: [] };
  addArchStrips(b, kx, kz);
  const built = finish(b);
  cache.set(key, built);
  return built;
}

/*
 * The walks beside the tunnel road: one raised footpath per side, from portal to portal. They are built from the same
 * strips as the arch, so each strip belongs to exactly one chunk and the walks join end to end with no gap or overlap.
 * A walk is always built with the bore, so it is present whatever the chunk's detail. It is not a per-chunk scenery
 * box: scenery exists only for full-detail chunks, and a box over the whole span would be duplicated in each of them.
 */

/** The walk's inner and outer edge, metres from the road's centreline: the drivable boundary, and the walk's width beyond. */
function walkEdges(): { inner: number; outer: number } {
  return { inner: HIGHWAY_BOUNDARY_HALF_WIDTH_METERS, outer: HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + TUNNEL_WALK_WIDTH_METERS };
}

/**
 * One closed box, from x0 to x1, y0 to y1, z0 to z1. Every face is kept, so a box is closed on its own. Each face's corners
 * are listed so that the counter-clockwise triangle normal (cross(b - a, c - a)) agrees with the face's declared normal:
 * the top faces point up and the bottom faces point down, so the default front-face culling keeps them.
 */
export function addBox(b: Builder, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
  const faces: [[number, number, number], [number, number, number][]][] = [
    [[0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]],
    [[0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
    [[0, 0, -1], [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]]],
    [[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]],
    [[-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
  ];
  for (const [[nx, ny, nz], corners] of faces) {
    const first = pushVertex(b, ...(corners[0] as [number, number, number]), nx, ny, nz);
    for (let k = 1; k < 4; k += 1) pushVertex(b, ...(corners[k] as [number, number, number]), nx, ny, nz);
    b.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
}

/** The walks over the strips the test accepts. `keep` gets a strip's x range and its midpoint owner. */
function buildWalk(keep: (xa: number, xb: number) => boolean): MeshBuffers | null {
  const b: Builder = { positions: [], normals: [], indices: [] };
  const { x0, x1, zc } = tunnelSpan();
  const { inner, outer } = walkEdges();
  const count = Math.max(1, Math.round((x1 - x0) / STRIP_METERS));
  const step = (x1 - x0) / count;
  for (let s = 0; s < count; s += 1) {
    const xa = x0 + s * step;
    const xb = xa + step;
    if (!keep(xa, xb)) continue;
    for (const side of [-1, 1]) {
      const za = zc + side * inner;
      const zb = zc + side * outer;
      addBox(b, xa, xb, TUNNEL_FLOOR_METERS, TUNNEL_FLOOR_METERS + TUNNEL_WALK_HEIGHT_METERS, Math.min(za, zb), Math.max(za, zb));
    }
  }
  return finish(b);
}

const walkCache = new Map<string, MeshBuffers | null>();

/** The walks for canonical chunk (kx, kz): the strips whose midpoint the chunk owns. Null when it holds no walk. */
export function tunnelWalkForChunk(kx: number, kz: number): MeshBuffers | null {
  const key = `${kx},${kz}`;
  if (walkCache.has(key)) return walkCache.get(key) ?? null;
  const { zc } = tunnelSpan();
  const built = buildWalk((xa, xb) => {
    const mid = owner((xa + xb) / 2, zc);
    return mid.kx === kx && mid.kz === kz;
  });
  walkCache.set(key, built);
  return built;
}

let wholeWalk: MeshBuffers | null | undefined;

/** The walks over the whole span, for a city that is not streamed. */
export function tunnelWalkWhole(): MeshBuffers | null {
  if (wholeWalk === undefined) wholeWalk = buildWalk(() => true);
  return wholeWalk;
}
