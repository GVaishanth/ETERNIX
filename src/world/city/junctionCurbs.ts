/*
 * Curbs at the city's streets and intersections, one continuous line like the tunnel walks (tunnelBore.ts).
 *
 * Three pieces make up the curb:
 *  - a straight run along both edges of every city street, between its two junctions;
 *  - a stub along each junction arm, from the corner fillet's end to the footprint edge, where the street run begins;
 *  - a quarter-arc fillet in each corner where a vertical arm (north/south) and a horizontal arm (east/west) meet.
 * Behind each fillet, the corner of the pad is filled with the walk surface (the shoulder's colour), so the corner
 * between the kerb and the pad edge is not left as empty asphalt.
 *
 * Every piece is owned by the chunk of its midpoint (a junction's pieces by its centre), and built per chunk in
 * canonical coordinates, the same way as the walks, so a street's curb is never split between chunks.
 */
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import type { MeshBuffers } from '../roadMeshData';
import { sampleAtDistance } from '../roadGeometry';
import type { RoadNetwork, RoadPort, RoadSegment } from '../roadTypes';
import { chunkOfPoint } from '../streaming/chunkGrid';

/** Kerb width (the band between the two radii, and the straight band's width), metres. */
export const CURB_WIDTH_METERS = 0.35;
/** Kerb height above the road's surface, metres (the prototype kerb's height). */
export const CURB_HEIGHT_METERS = 0.14;
/** The fillet's outer radius, metres: the corner rounds at this distance from the corner's centre. */
export const CURB_RADIUS_METERS = 2.5;
/** Clearance kept between a kerb and the junction's footprint edge, metres. */
const FOOTPRINT_CLEARANCE_METERS = 0.2;
/** Arc segments for one 90 degree fillet. */
export const ARC_STEPS = 16;
/** Length of one straight kerb piece along a street, metres. Pieces are owned by their midpoint's chunk. */
const RUN_STEP_METERS = 5;
/** How far a straight band's base sinks below the road's surface, so no gap shows on a slope, metres. */
const BASE_SINK_METERS = 0.2;

export interface KerbPoint {
  x: number;
  y: number;
  z: number;
}

/** A straight band of curb from a to b, lying outward along the horizontal normal (nx, nz). */
export interface KerbRun {
  a: KerbPoint;
  b: KerbPoint;
  nx: number;
  nz: number;
  /** The street's id for a street run, the junction's id for a stub. */
  segmentId: string;
  kind: 'street' | 'stub';
  chunk: string;
}

/** A corner fillet: an arc centred at `centre`, from the vertical arm's edge at vEnd to the horizontal arm's at hEnd. */
export interface KerbFillet {
  junctionId: string;
  centre: { x: number; z: number };
  radius: number;
  y: number;
  sx: 1 | -1;
  sz: 1 | -1;
  vEnd: { x: number; z: number };
  hEnd: { x: number; z: number };
  /** The junction's centre, the arms' half widths, and the footprint's half size. */
  jx: number;
  jz: number;
  ax: number;
  az: number;
  h: number;
  chunk: string;
  /**
   * A corner with no room for a curve (filletRadiusFor is null): no kerb, only the walk surface filling its square, so the
   * corner is grey like the rest of the walk. Its radius is zero.
   */
  plain?: boolean;
}

export interface KerbLayout {
  fillets: KerbFillet[];
  runs: KerbRun[];
}

interface Quadrant {
  readonly vertical: 'north' | 'south';
  readonly horizontal: 'east' | 'west';
  /** Signs of the corner: +1 north / east, -1 south / west. */
  readonly sx: 1 | -1;
  readonly sz: 1 | -1;
}

const QUADRANTS: readonly Quadrant[] = [
  { vertical: 'north', horizontal: 'east', sx: 1, sz: 1 },
  { vertical: 'south', horizontal: 'east', sx: 1, sz: -1 },
  { vertical: 'south', horizontal: 'west', sx: -1, sz: -1 },
  { vertical: 'north', horizontal: 'west', sx: -1, sz: 1 },
];

/**
 * The fillet's radius for a corner, or null when the corner has no room for a kerb. `ax` is the half width of the
 * vertical arm (the corner's x edge), `az` the half width of the horizontal arm (its z edge), `h` the footprint's half
 * size. The kerb's far end must stay inside the footprint.
 */
export function filletRadiusFor(ax: number, az: number, h: number): number | null {
  const reach = Math.max(ax, az);
  const radius = Math.min(CURB_RADIUS_METERS, h - reach - FOOTPRINT_CLEARANCE_METERS);
  if (!(radius > CURB_WIDTH_METERS + 0.3)) return null;
  return radius;
}

interface Builder {
  positions: number[];
  normals: number[];
  indices: number[];
}

function newBuilder(): Builder {
  return { positions: [], normals: [], indices: [] };
}

function pushVertex(b: Builder, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  const index = b.positions.length / 3;
  b.positions.push(x, y, z);
  b.normals.push(nx, ny, nz);
  return index;
}

function pushQuad(b: Builder, p: number[][], n: number[][]): void {
  const first = pushVertex(b, p[0]![0]!, p[0]![1]!, p[0]![2]!, n[0]![0]!, n[0]![1]!, n[0]![2]!);
  const second = pushVertex(b, p[1]![0]!, p[1]![1]!, p[1]![2]!, n[1]![0]!, n[1]![1]!, n[1]![2]!);
  const third = pushVertex(b, p[2]![0]!, p[2]![1]!, p[2]![2]!, n[2]![0]!, n[2]![1]!, n[2]![2]!);
  const fourth = pushVertex(b, p[3]![0]!, p[3]![1]!, p[3]![2]!, n[3]![0]!, n[3]![1]!, n[3]![2]!);
  b.indices.push(first, second, third, first, third, fourth);
}

function sameNormal(nx: number, ny: number, nz: number): number[][] {
  return [
    [nx, ny, nz],
    [nx, ny, nz],
    [nx, ny, nz],
    [nx, ny, nz],
  ];
}

/** One straight band of curb: a top, an outer wall, and an inner wall that sits on the road's edge. */
function addBand(walls: Builder, top: Builder, run: KerbRun): void {
  const ox = run.nx * CURB_WIDTH_METERS;
  const oz = run.nz * CURB_WIDTH_METERS;
  const yA = run.a.y + CURB_HEIGHT_METERS;
  const yB = run.b.y + CURB_HEIGHT_METERS;
  const gA = run.a.y - BASE_SINK_METERS;
  const gB = run.b.y - BASE_SINK_METERS;
  const inA = [run.a.x, yA, run.a.z];
  const inB = [run.b.x, yB, run.b.z];
  const outA = [run.a.x + ox, yA, run.a.z + oz];
  const outB = [run.b.x + ox, yB, run.b.z + oz];
  pushQuad(top, [inA!, outA!, outB!, inB!], sameNormal(0, 1, 0));
  pushQuad(walls, [[outA![0]!, gA, outA![2]!], outA!, outB!, [outB![0]!, gB, outB![2]!]], sameNormal(run.nx, 0, run.nz));
  pushQuad(walls, [[inB![0]!, gB, inB![2]!], inB!, inA!, [inA![0]!, gA, inA![2]!]], sameNormal(-run.nx, 0, -run.nz));
}

/** One fillet kerb: a curved band with a top, an outer wall and an inner wall. */
function addFillet(walls: Builder, top: Builder, f: KerbFillet): void {
  const ro = f.radius;
  const ri = f.radius - CURB_WIDTH_METERS;
  const yTop = f.y + CURB_HEIGHT_METERS;
  // The arc is centred in the corner, and runs over the 90 degrees that face the junction centre, so it sits on the
  // arms' side of the corner and clear of the arm lanes.
  const mid = Math.atan2(-f.sz, -f.sx);
  for (let k = 0; k < ARC_STEPS; k += 1) {
    const a0 = mid - Math.PI / 4 + (k / ARC_STEPS) * (Math.PI / 2);
    const a1 = mid - Math.PI / 4 + ((k + 1) / ARC_STEPS) * (Math.PI / 2);
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const cx = f.centre.x;
    const cz = f.centre.z;
    const outer0 = [cx + ro * c0, f.y, cz + ro * s0];
    const outer1 = [cx + ro * c1, f.y, cz + ro * s1];
    const inner0 = [cx + ri * c0, f.y, cz + ri * s0];
    const inner1 = [cx + ri * c1, f.y, cz + ri * s1];
    const top0 = [outer0[0]!, yTop, outer0[2]!];
    const top1 = [outer1[0]!, yTop, outer1[2]!];
    const itop0 = [inner0[0]!, yTop, inner0[2]!];
    const itop1 = [inner1[0]!, yTop, inner1[2]!];
    pushQuad(top, [itop0, top0, top1, itop1], sameNormal(0, 1, 0));
    pushQuad(
      walls,
      [outer0, top0, top1, outer1],
      [
        [c0, 0, s0],
        [c0, 0, s0],
        [c1, 0, s1],
        [c1, 0, s1],
      ],
    );
    pushQuad(
      walls,
      [inner1, itop1, itop0, inner0],
      [
        [-c1, 0, -s1],
        [-c1, 0, -s1],
        [-c0, 0, -s0],
        [-c0, 0, -s0],
      ],
    );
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

function chunkKey(x: number, z: number): string {
  const owner = chunkOfPoint(x, z, WORLD_STREAMING_CONFIG.chunkSizeMeters);
  return `${owner.kx},${owner.kz}`;
}

function portsById(segment: RoadSegment): Map<string, RoadPort> {
  return new Map(segment.ports.map((port) => [port.id, port]));
}

/** The fillets of one junction, and the stubs that run from each fillet's end to the footprint edge. */
function junctionKerb(segment: RoadSegment, fillets: KerbFillet[], runs: KerbRun[]): void {
  const junction = segment.junction;
  if (!junction) return;
  const { centre: c, halfSizeMeters: h } = junction;
  const ports = portsById(segment);
  const chunk = chunkKey(c.x, c.z);
  for (const q of QUADRANTS) {
    const vertical = ports.get(q.vertical);
    const horizontal = ports.get(q.horizontal);
    if (!vertical || !horizontal) continue;
    const ax = vertical.widthMeters / 2;
    const az = horizontal.widthMeters / 2;
    const radius = filletRadiusFor(ax, az, h);
    if (radius === null) {
      // No room for a curve here: the corner is filled with the walk surface, with no kerb (see addPlainCornerWalk).
      const corner = { x: c.x + q.sx * ax, z: c.z + q.sz * az };
      fillets.push({
        junctionId: segment.id,
        centre: corner,
        radius: 0,
        y: c.y,
        sx: q.sx,
        sz: q.sz,
        vEnd: corner,
        hEnd: corner,
        jx: c.x,
        jz: c.z,
        ax,
        az,
        h,
        chunk,
        plain: true,
      });
      continue;
    }
    const fillet: KerbFillet = {
      junctionId: segment.id,
      centre: { x: c.x + q.sx * (ax + radius), z: c.z + q.sz * (az + radius) },
      radius,
      y: c.y,
      sx: q.sx,
      sz: q.sz,
      vEnd: { x: c.x + q.sx * ax, z: c.z + q.sz * (az + radius) },
      hEnd: { x: c.x + q.sx * (ax + radius), z: c.z + q.sz * az },
      jx: c.x,
      jz: c.z,
      ax,
      az,
      h,
      chunk,
    };
    fillets.push(fillet);
    // The vertical arm's kerb on this side: from the fillet's end out to the footprint edge.
    runs.push({
      a: { x: fillet.vEnd.x, y: c.y, z: fillet.vEnd.z },
      b: { x: c.x + q.sx * ax, y: c.y, z: c.z + q.sz * h },
      nx: q.sx,
      nz: 0,
      segmentId: segment.id,
      kind: 'stub',
      chunk,
    });
    // The horizontal arm's kerb on this side.
    runs.push({
      a: { x: fillet.hEnd.x, y: c.y, z: fillet.hEnd.z },
      b: { x: c.x + q.sx * h, y: c.y, z: c.z + q.sz * az },
      nx: 0,
      nz: q.sz,
      segmentId: segment.id,
      kind: 'stub',
      chunk,
    });
  }
}

/**
 * The curb along both edges of one city street, from its start port to its end port, in pieces of RUN_STEP_METERS.
 * Each kerb point takes the height of the street's own centreline at the same distance along it, so the curb follows the
 * road's profile (an embankment rises above the straight line between the ports). A street whose centreline is straight
 * between its ports gets the same heights it always did. Without a centreline the ports' straight line is used.
 */
function streetKerb(segment: RoadSegment, runs: KerbRun[]): void {
  const start = segment.ports.find((port) => port.id === 'start');
  const end = segment.ports.find((port) => port.id === 'end');
  if (!start || !end) return;
  const dx = end.position.x - start.position.x;
  const dz = end.position.z - start.position.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return;
  // Unit normal to the street, pointing to its left.
  const nx = -dz / length;
  const nz = dx / length;
  const half = segment.roadWidthMeters / 2;
  const count = Math.max(1, Math.round(length / RUN_STEP_METERS));
  const centreline = segment.centerline;
  // Height of the road at fraction t (0 to 1) along the street, from the street's own centreline.
  const heightAt = (t: number): number =>
    centreline ? sampleAtDistance(centreline, t * length).point.y : start.position.y + (end.position.y - start.position.y) * t;
  const at = (t: number, side: number): KerbPoint => ({
    x: start.position.x + dx * t + side * half * nx,
    y: heightAt(t),
    z: start.position.z + dz * t + side * half * nz,
  });
  for (const side of [-1, 1]) {
    for (let k = 0; k < count; k += 1) {
      const a = at(k / count, side);
      const b = at((k + 1) / count, side);
      runs.push({
        a,
        b,
        nx: side * nx,
        nz: side * nz,
        segmentId: segment.id,
        kind: 'street',
        chunk: chunkKey((a.x + b.x) / 2, (a.z + b.z) / 2),
      });
    }
  }
}

const layoutCache = new WeakMap<RoadNetwork, KerbLayout>();

/**
 * Every fillet and straight kerb run of the network, each with the chunk that owns it. Underground pads and tunnel
 * streets get none: the bore is not kerbed, and its pads have no corner to round.
 */
export function kerbLayoutOf(network: RoadNetwork): KerbLayout {
  const cached = layoutCache.get(network);
  if (cached) return cached;
  const fillets: KerbFillet[] = [];
  const runs: KerbRun[] = [];
  for (const segment of network.segments) {
    if (segment.underground) continue;
    if (segment.kind === 'junction') junctionKerb(segment, fillets, runs);
    else if (segment.kind === 'straight' && segment.roadType === 'city') streetKerb(segment, runs);
  }
  const layout: KerbLayout = { fillets, runs };
  layoutCache.set(network, layout);
  return layout;
}

/** The walk surface's height above the pad, metres: just above the asphalt, so the surface shows and does not z-fight. */
const WALK_LIFT_METERS = 0.005;
/** Arc segments for the walk's fan behind one corner. */
export const WALK_ARC_STEPS = 16;

/**
 * The corner of the pad behind one fillet, filled with the walk surface. It is the square between the two stubs and the
 * pad edges, less the strip the kerb's road-side gutter takes. Its inner edge is the kerb's inner arc, so the walk runs
 * straight up to the kerb. Three pieces: the strip beyond the vertical stub, the strip beyond the horizontal stub, and
 * a quarter-disc fan at the kerb's arc.
 */
function addCornerWalk(b: Builder, f: KerbFillet): void {
  const { sx, sz, radius: r, ax, az, h } = f;
  const W = CURB_WIDTH_METERS;
  const y = f.y + WALK_LIFT_METERS;
  // Local (u, v) in the corner's own frame, mapped to the world by the quadrant's signs.
  const p = (u: number, v: number): number[] => [f.jx + sx * u, y, f.jz + sz * v];
  const up = sameNormal(0, 1, 0);
  // The strip beyond the vertical stub: from the kerb's arc out to the pad's far edge.
  pushQuad(b, [p(ax + r, az + W), p(h, az + W), p(h, h), p(ax + r, h)], up);
  // The strip beyond the horizontal stub.
  pushQuad(b, [p(ax + W, az + r), p(ax + r, az + r), p(ax + r, h), p(ax + W, h)], up);
  // The quarter-disc between the kerb's inner arc and the corner's centre.
  const cu = ax + r;
  const cv = az + r;
  const rho = r - W;
  const arc: number[][] = [];
  for (let k = 0; k <= WALK_ARC_STEPS; k += 1) {
    const theta = Math.PI + (k / WALK_ARC_STEPS) * (Math.PI / 2);
    arc.push(p(cu + rho * Math.cos(theta), cv + rho * Math.sin(theta)));
  }
  const centre = p(cu, cv);
  for (let k = 0; k < WALK_ARC_STEPS; k += 1) {
    const a0 = arc[k]!;
    const a1 = arc[k + 1]!;
    const first = pushVertex(b, centre[0]!, y, centre[2]!, 0, 1, 0);
    const second = pushVertex(b, a0[0]!, y, a0[2]!, 0, 1, 0);
    const third = pushVertex(b, a1[0]!, y, a1[2]!, 0, 1, 0);
    b.indices.push(first, second, third);
  }
}

/** The curb's meshes: the walls, in the walk's concrete; the top band, in the road's yellow; the walk behind the corner. */
export interface CurbMeshes {
  walls: MeshBuffers | null;
  border: MeshBuffers | null;
  /** The walk surface behind each corner's kerb, between the kerb and the pad edge. */
  walk: MeshBuffers | null;
}

/** The walk surface filling a corner that has no curve: the whole square between the two arms and the footprint's edges. */
function addPlainCornerWalk(b: Builder, f: KerbFillet): void {
  const { sx, sz, ax, az, h } = f;
  const y = f.y + WALK_LIFT_METERS;
  const p = (u: number, v: number): number[] => [f.jx + sx * u, y, f.jz + sz * v];
  const up = sameNormal(0, 1, 0);
  pushQuad(b, [p(ax, az), p(h, az), p(h, h), p(ax, h)], up);
}

function buildAll(fillets: KerbFillet[], runs: KerbRun[]): CurbMeshes | null {
  const walls = newBuilder();
  const top = newBuilder();
  const walk = newBuilder();
  for (const fillet of fillets) {
    if (fillet.plain) {
      addPlainCornerWalk(walk, fillet);
      continue;
    }
    addFillet(walls, top, fillet);
    addCornerWalk(walk, fillet);
  }
  for (const run of runs) addBand(walls, top, run);
  const meshes: CurbMeshes = { walls: finish(walls), border: finish(top), walk: finish(walk) };
  if (!meshes.walls && !meshes.border && !meshes.walk) return null;
  return meshes;
}

const chunkCache = new WeakMap<RoadNetwork, Map<string, CurbMeshes | null>>();

/** The curbs whose owning chunk is canonical chunk (kx, kz). Null when it has none. */
export function junctionCurbsForChunk(network: RoadNetwork, kx: number, kz: number): CurbMeshes | null {
  let perNetwork = chunkCache.get(network);
  if (!perNetwork) {
    perNetwork = new Map();
    chunkCache.set(network, perNetwork);
  }
  const key = `${kx},${kz}`;
  if (perNetwork.has(key)) return perNetwork.get(key) ?? null;
  const layout = kerbLayoutOf(network);
  const built = buildAll(
    layout.fillets.filter((fillet) => fillet.chunk === key),
    layout.runs.filter((run) => run.chunk === key),
  );
  perNetwork.set(key, built);
  return built;
}

/**
 * The curbs of the given segments only: the corner fillets of the junctions among them, and the runs of the streets and
 * stubs among them. A curb belongs to the segment it lies on, as the road does, so a patch of roads gets exactly its own
 * kerbs and none of its neighbours'. Used by the 4K test patch (cityPatch.ts).
 */
export function junctionCurbsOfSegments(network: RoadNetwork, segmentIds: ReadonlySet<string>): CurbMeshes | null {
  const layout = kerbLayoutOf(network);
  return buildAll(
    layout.fillets.filter((fillet) => segmentIds.has(fillet.junctionId)),
    layout.runs.filter((run) => segmentIds.has(run.segmentId)),
  );
}

const wholeCache = new WeakMap<RoadNetwork, CurbMeshes | null>();

/** The curbs over the whole network, for a city that is not streamed. */
export function junctionCurbsWhole(network: RoadNetwork): CurbMeshes | null {
  if (wholeCache.has(network)) return wholeCache.get(network) ?? null;
  const layout = kerbLayoutOf(network);
  const built = buildAll(layout.fillets, layout.runs);
  wholeCache.set(network, built);
  return built;
}
