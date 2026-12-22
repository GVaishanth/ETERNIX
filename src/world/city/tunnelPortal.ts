/*
 * The tunnel's entrances. Each mouth has a portal: a concrete arch frame that rings the bore's opening, a band of amber
 * lights under the arch's soffit, and a dark sign board on top with an amber edge. The frame stands in the cut over the
 * bore, so the mouth reads from the road and from the air. It is visual only; the road keeps its floor, and no car meets it.
 *
 * Built per streamed chunk, in canonical coordinates, the same way as the bore (tunnelBoreForChunk): a portal belongs to the
 * chunk that owns its mouth's midpoint.
 */
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import type { MeshBuffers } from '../roadMeshData';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeX } from './cityLayout';
import { TUNNEL_BORE_RADIUS_METERS, tunnelSpan } from './tunnelBore';

/** Depth of the frame along the road, metres: half on each side of the mouth. */
const FRAME_DEPTH_HALF_METERS = 1.2;
/** The frame's thickness outward from the bore, metres. */
const FRAME_THICKNESS_METERS = 1.2;
/** The amber band under the soffit: from just outside the bore to this far out, metres. */
const LIGHT_BAND_METERS = 0.25;
/** Arch segments: the frame and the light band are built in this many pieces around the arch. */
const ARCH_SEGMENTS = 24;
/** The amber band runs along the soffit between these angles, so it stops short of the legs, radians. */
const BAND_FROM_RADIANS = 0.35;
const BAND_TO_RADIANS = Math.PI - 0.35;
/** The sign board stands above the crown, metres: its height, its half-width across the road, and its thickness. */
const SIGN_HEIGHT_METERS = 1.8;
const SIGN_HALF_WIDTH_METERS = 9;
const SIGN_THICKNESS_METERS = 0.6;
const SIGN_EDGE_METERS = 0.25;

type Vec = [number, number, number];

interface Builder {
  positions: number[];
  normals: number[];
  indices: number[];
}

function emptyBuilder(): Builder {
  return { positions: [], normals: [], indices: [] };
}

/** One planar quad, its normal turned to face away from the prism's centre. */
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
  const outward = n[0] * cx + n[1] * cy + n[2] * cz;
  const order: Vec[] = outward < 0 ? [p0, p3, p2, p1] : [p0, p1, p2, p3];
  if (outward < 0) n = [-n[0], -n[1], -n[2]];
  const first = b.positions.length / 3;
  for (const v of order) {
    b.positions.push(v[0], v[1], v[2]);
    b.normals.push(n[0], n[1], n[2]);
  }
  b.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
}

/**
 * A closed convex prism with four-cornered faces at the two ends: `near` at the low x and `far` at the high x. The corners
 * of each end are in cyclic order, so the side faces join them.
 */
function addPrism(b: Builder, near: [Vec, Vec, Vec, Vec], far: [Vec, Vec, Vec, Vec]): void {
  const [n0, n1, n2, n3] = near;
  const [f0, f1, f2, f3] = far;
  const all: Vec[] = [n0, n1, n2, n3, f0, f1, f2, f3];
  const count = all.length;
  const centre: Vec = [
    all.reduce((sum, v) => sum + v[0], 0) / count,
    all.reduce((sum, v) => sum + v[1], 0) / count,
    all.reduce((sum, v) => sum + v[2], 0) / count,
  ];
  pushQuad(b, [n0, n1, n2, n3], centre);
  pushQuad(b, [f0, f3, f2, f1], centre);
  pushQuad(b, [n0, n1, f1, f0], centre);
  pushQuad(b, [n1, n2, f2, f1], centre);
  pushQuad(b, [n2, n3, f3, f2], centre);
  pushQuad(b, [n3, n0, f0, f3], centre);
}

/** A point on the arch at angle phi (0 = the +z springline, pi/2 = the crown, pi = the -z springline), radius r, height at y=0 base. */
function archAt(zc: number, r: number, phi: number): Vec {
  return [0, r * Math.sin(phi), zc + r * Math.cos(phi)];
}

/** An arch band between two radii and two angles, from the mouth's near face to its far face at x = xa and x = xb. */
function addArchBand(b: Builder, xa: number, xb: number, zc: number, rInner: number, rOuter: number, phi0: number, phi1: number): void {
  const at = (x: number, r: number, phi: number): Vec => {
    const p = archAt(zc, r, phi);
    return [x, p[1], p[2]];
  };
  const near: [Vec, Vec, Vec, Vec] = [at(xa, rInner, phi0), at(xa, rOuter, phi0), at(xa, rOuter, phi1), at(xa, rInner, phi1)];
  const far: [Vec, Vec, Vec, Vec] = [at(xb, rInner, phi0), at(xb, rOuter, phi0), at(xb, rOuter, phi1), at(xb, rInner, phi1)];
  addPrism(b, near, far);
}

/** The frame and sign at one mouth, at x = mouthX. The frame is concrete; the band and the sign's edge are amber. */
function addPortal(concrete: Builder, light: Builder, mouthX: number, zc: number): void {
  const R = TUNNEL_BORE_RADIUS_METERS;
  const xa = mouthX - FRAME_DEPTH_HALF_METERS;
  const xb = mouthX + FRAME_DEPTH_HALF_METERS;
  // The frame: an arch ring just outside the bore, from the floor on one side, over the crown, to the floor on the other.
  const frameInner = R + LIGHT_BAND_METERS;
  const frameOuter = frameInner + FRAME_THICKNESS_METERS;
  for (let k = 0; k < ARCH_SEGMENTS; k += 1) {
    const phi0 = (k / ARCH_SEGMENTS) * Math.PI;
    const phi1 = ((k + 1) / ARCH_SEGMENTS) * Math.PI;
    addArchBand(concrete, xa, xb, zc, frameInner, frameOuter, phi0, phi1);
  }
  // The amber band: the soffit's light, between the bore and the frame, along the arch between the legs.
  const bandPhi0 = BAND_FROM_RADIANS;
  const bandPhi1 = BAND_TO_RADIANS;
  for (let k = 0; k < ARCH_SEGMENTS; k += 1) {
    const p0 = bandPhi0 + ((bandPhi1 - bandPhi0) * k) / ARCH_SEGMENTS;
    const p1 = bandPhi0 + ((bandPhi1 - bandPhi0) * (k + 1)) / ARCH_SEGMENTS;
    addArchBand(light, xa + 0.05, xb - 0.05, zc, R, R + LIGHT_BAND_METERS, p0, p1);
  }
  // The sign board follows the arch: a curved band 0.4 m outside the frame, over the crown, spanning the sign's half-width.
  // Its ends stop where the arch is at |z - zc| = half, so the board sits on the arch instead of floating above it.
  const half = SIGN_HALF_WIDTH_METERS;
  const r0 = frameOuter + 0.4;
  const r1 = r0 + SIGN_HEIGHT_METERS;
  const phiLo = Math.acos(Math.min(1, half / r0));
  const phiHi = Math.PI - phiLo;
  const sxa = mouthX - SIGN_THICKNESS_METERS / 2;
  const sxb = mouthX + SIGN_THICKNESS_METERS / 2;
  for (let k = 0; k < ARCH_SEGMENTS; k += 1) {
    const p0 = phiLo + ((phiHi - phiLo) * k) / ARCH_SEGMENTS;
    const p1 = phiLo + ((phiHi - phiLo) * (k + 1)) / ARCH_SEGMENTS;
    addArchBand(concrete, sxa, sxb, zc, r0, r1, p0, p1);
    // The amber edge along the sign's underside, just inside it.
    addArchBand(light, sxa - 0.05, sxb + 0.05, zc, r0 - 0.1, r0 + SIGN_EDGE_METERS, p0, p1);
  }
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

/** The portal buffers: the concrete frame and sign, and the amber lights. */
export interface TunnelPortalMeshes {
  concrete: MeshBuffers | null;
  light: MeshBuffers | null;
}

/** The two mouths of the bore, in canonical x, with the highway's centre line. */
function mouths(): { x: number; zc: number }[] {
  const { zc } = tunnelSpan();
  return [
    { x: nodeX(TUNNEL_FIRST_NODE), zc },
    { x: nodeX(TUNNEL_LAST_NODE), zc },
  ];
}

function buildPortals(keep: (x: number, z: number) => boolean): TunnelPortalMeshes {
  const concrete = emptyBuilder();
  const light = emptyBuilder();
  for (const { x, zc } of mouths()) {
    if (!keep(x, zc)) continue;
    addPortal(concrete, light, x, zc);
  }
  return { concrete: finish(concrete), light: finish(light) };
}

const chunkCache = new Map<string, TunnelPortalMeshes>();

/** The portals whose mouth canonical chunk (kx, kz) owns. Null buffers draw nothing. */
export function tunnelPortalForChunk(kx: number, kz: number): TunnelPortalMeshes {
  const key = `${kx},${kz}`;
  const cached = chunkCache.get(key);
  if (cached) return cached;
  const built = buildPortals((x, z) => {
    const owner = chunkOfPoint(x, z, WORLD_STREAMING_CONFIG.chunkSizeMeters);
    return owner.kx === kx && owner.kz === kz;
  });
  chunkCache.set(key, built);
  return built;
}

let wholePortals: TunnelPortalMeshes | undefined;

/** Both portals, for a city that is not streamed. */
export function tunnelPortalWhole(): TunnelPortalMeshes {
  if (!wholePortals) wholePortals = buildPortals(() => true);
  return wholePortals;
}

