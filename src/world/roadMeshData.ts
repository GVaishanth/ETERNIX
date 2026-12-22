import type { Vec3 } from '../core/types';
import { HIGHWAY_ROAD_HALF_WIDTH_METERS, ROAD_NETWORK_CONFIG } from '../config/roadConfig';
import { offsetPoint, sampleAtDistance } from './roadGeometry';
import type { RoadNetwork, RoadSegment } from './roadTypes';

/*
 * Pure mesh data for the road network. No Three.js: the render layer turns these buffers into BufferGeometry once,
 * at load time. Every vertex is derived from the same centreline samples as the boundary (roadBoundary.ts), so the
 * visible road and the drivable region cannot drift apart.
 *
 * Layers (each becomes one merged mesh with one shared material):
 *   asphalt        road surface and junction pads, y = 0
 *   dirt           dirt road surface, y = 0, no markings
 *   shoulders      grass-edge shoulders, y = -0.03 (below the road, so no z-fighting)
 *   markingsWhite  dashed dividers, solid edges, stop lines, start line, arrows (y = 0.012 / 0.02, polygonOffset)
 *   markingsYellow double centre line
 *   guardrails     vertical panels on the outer edge and dead-end caps
 * Plus instance lists: posts and static blocks.
 *
 * Winding: every quad is oriented so its triangles face the declared normal, so no mesh is culled by mistake.
 */

export interface MeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
}

export interface PostInstance {
  position: Vec3;
  /** Yaw of the road the post stands beside. Posts are oriented along it. */
  headingRadians: number;
}

export interface BlockInstance {
  centre: Vec3;
  widthMeters: number;
  depthMeters: number;
  heightMeters: number;
}

export interface RoadMeshData {
  asphalt: MeshBuffers;
  /** Dirt roads (SurfaceType 'dirt'). No markings. */
  dirt: MeshBuffers;
  shoulders: MeshBuffers;
  markingsWhite: MeshBuffers;
  markingsYellow: MeshBuffers;
  guardrails: MeshBuffers;
  posts: PostInstance[];
  blocks: BlockInstance[];
}

/** Static validation props on the infield and beyond the spur ends. Not city content. */
export const ROAD_TEST_BLOCKS: BlockInstance[] = [
  { centre: { x: -180, y: 0, z: 110 }, widthMeters: 40, depthMeters: 30, heightMeters: ROAD_NETWORK_CONFIG.blockHeightMeters },
  { centre: { x: -250, y: 0, z: 60 }, widthMeters: 24, depthMeters: 24, heightMeters: ROAD_NETWORK_CONFIG.blockHeightMeters },
  { centre: { x: -110, y: 0, z: 40 }, widthMeters: 20, depthMeters: 30, heightMeters: ROAD_NETWORK_CONFIG.blockHeightMeters },
  { centre: { x: 60, y: 0, z: 300 }, widthMeters: 40, depthMeters: 40, heightMeters: ROAD_NETWORK_CONFIG.blockHeightMeters },
  { centre: { x: -420, y: 0, z: 300 }, widthMeters: 50, depthMeters: 50, heightMeters: ROAD_NETWORK_CONFIG.blockHeightMeters },
  { centre: { x: -300, y: 0, z: 380 }, widthMeters: 60, depthMeters: 40, heightMeters: ROAD_NETWORK_CONFIG.blockHeightMeters },
  { centre: { x: -180, y: 0, z: 480 }, widthMeters: 40, depthMeters: 40, heightMeters: ROAD_NETWORK_CONFIG.blockHeightMeters },
];

/** Growable vertex and index buffer. Quads are added with a declared normal, and winding follows that normal. */
class MeshAccumulator {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly indices: number[] = [];

  addTriangle(a: Vec3, b: Vec3, c: Vec3, normal: Vec3): void {
    // Orient the triangle so its geometric normal agrees with the declared normal.
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const agrees = nx * normal.x + ny * normal.y + nz * normal.z >= 0;
    const base = this.positions.length / 3;
    const order = agrees ? [a, b, c] : [a, c, b];
    for (const p of order) {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(normal.x, normal.y, normal.z);
    }
    this.indices.push(base, base + 1, base + 2);
  }

  addQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, normal: Vec3): void {
    // a-b-c-d in order around the quad.
    this.addTriangle(a, b, c, normal);
    this.addTriangle(a, c, d, normal);
  }

  build(): MeshBuffers {
    const vertexCount = this.positions.length / 3;
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      indices: new Uint32Array(this.indices),
      vertexCount,
      triangleCount: this.indices.length / 3,
    };
  }
}

const UP: Vec3 = { x: 0, y: 1, z: 0 };

/**
 * A point across the road: `offset` metres to the right of the centreline point, and `y` metres above the centreline's
 * own height at that point. The centreline carries the road's elevation, so a flat road has y equal to its offset.
 */
function at(point: Vec3, heading: number, offset: number, y: number): Vec3 {
  const p = offsetPoint(point, heading, offset);
  return { x: p.x, y: point.y + y, z: p.z };
}

/**
 * A strip across the travel direction, between two lateral offsets, from arc length s0 to s1 along a centreline.
 * Subdivided at maxStep so curves stay smooth.
 */
function ribbon(
  acc: MeshAccumulator,
  segment: RoadSegment,
  s0: number,
  s1: number,
  offsetA: number,
  offsetB: number,
  y: number,
  maxStep: number,
): void {
  const line = segment.centerline;
  if (!line || !(s1 > s0)) return;
  const steps = Math.max(1, Math.ceil((s1 - s0) / maxStep));
  for (let i = 0; i < steps; i += 1) {
    const sa = s0 + ((s1 - s0) * i) / steps;
    const sb = s0 + ((s1 - s0) * (i + 1)) / steps;
    const pa = sampleAtDistance(line, sa);
    const pb = sampleAtDistance(line, sb);
    acc.addQuad(
      at(pa.point, pa.heading, offsetA, y),
      at(pa.point, pa.heading, offsetB, y),
      at(pb.point, pb.heading, offsetB, y),
      at(pb.point, pb.heading, offsetA, y),
      UP,
    );
  }
}

/*
 * Dirt surface. Uneven: humps along the road and two wheel ruts across it, so no dirt road is a flat sheet. The height
 * is added to the lane's own height, and it stays between DIRT_MIN_M and the top of the humps, so the surface never
 * sinks through the ground. It is visual only: the lane and the car keep the lane height.
 */
const DIRT_BASE_M = 0.04;
const DIRT_HUMP_M = 0.035;
const DIRT_RUT_M = 0.03;
const DIRT_MIN_M = 0.01;
const DIRT_ACROSS_STRIPS = 6;

/** Surface height above the lane at arc length s and lateral offset t (metres right of the centreline). */
export function dirtSurfaceHeight(s: number, lateral: number, roadHalf: number, phase: number): number {
  const humps = DIRT_HUMP_M * (0.5 + 0.5 * Math.sin(s * 0.23 + phase) * Math.cos(lateral * 1.7 + phase * 0.5));
  let rut = 0;
  for (const centre of [-roadHalf * 0.45, roadHalf * 0.45]) {
    rut += DIRT_RUT_M * Math.exp(-(((lateral - centre) / 0.9) ** 2));
  }
  return Math.max(DIRT_MIN_M, DIRT_BASE_M + humps - rut);
}

/** A stable phase per segment, so each dirt road has its own bumps and does not repeat its neighbour's. */
function dirtPhase(segmentId: string): number {
  let hash = 0;
  for (let k = 0; k < segmentId.length; k += 1) hash = (hash * 31 + segmentId.charCodeAt(k)) % 100003;
  return (hash / 100003) * 2 * Math.PI;
}

/** The dirt road's surface, as a grid of quads along the road and across it. Each quad's normal follows its own slope. */
function dirtRibbon(acc: MeshAccumulator, segment: RoadSegment, roadHalf: number, maxStep: number): void {
  const line = segment.centerline;
  const L = segment.lengthMeters;
  if (!line || !(L > 0)) return;
  const along = Math.max(1, Math.ceil(L / maxStep));
  const phase = dirtPhase(segment.id);
  const grid: Vec3[][] = [];
  for (let a = 0; a <= along; a += 1) {
    const s = (L * a) / along;
    const sample = sampleAtDistance(line, s);
    const row: Vec3[] = [];
    for (let b = 0; b <= DIRT_ACROSS_STRIPS; b += 1) {
      const t = -roadHalf + (2 * roadHalf * b) / DIRT_ACROSS_STRIPS;
      row.push(at(sample.point, sample.heading, t, dirtSurfaceHeight(s, t, roadHalf, phase)));
    }
    grid.push(row);
  }
  for (let a = 0; a < along; a += 1) {
    for (let b = 0; b < DIRT_ACROSS_STRIPS; b += 1) {
      const p0 = grid[a]?.[b];
      const p1 = grid[a]?.[b + 1];
      const p2 = grid[a + 1]?.[b + 1];
      const p3 = grid[a + 1]?.[b];
      if (!p0 || !p1 || !p2 || !p3) continue;
      const ux = p2.x - p0.x;
      const uy = p2.y - p0.y;
      const uz = p2.z - p0.z;
      const vx = p3.x - p1.x;
      const vy = p3.y - p1.y;
      const vz = p3.z - p1.z;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      acc.addQuad(p0, p1, p2, p3, { x: nx, y: ny, z: nz });
    }
  }
}

/** A straight line across the road at arc length s, at a given heading, from offset a to offset b. */
function crossBar(acc: MeshAccumulator, point: Vec3, heading: number, a: number, b: number, y: number, depth: number, normal: Vec3): void {
  const forwardDepth = depth / 2;
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  // The points come from at(), so they already carry the height. Shifting along the road keeps it.
  const shift = (p: Vec3, d: number): Vec3 => ({ x: p.x + fx * d, y: p.y, z: p.z + fz * d });
  const aLow = shift(at(point, heading, a, y), -forwardDepth);
  const bLow = shift(at(point, heading, b, y), -forwardDepth);
  const bHigh = shift(at(point, heading, b, y), forwardDepth);
  const aHigh = shift(at(point, heading, a, y), forwardDepth);
  acc.addQuad(aLow, bLow, bHigh, aHigh, normal);
}

/** Dashes along a segment: `dash` metres on, `gap` metres off, starting at s = 0. */
function dashedRibbon(
  acc: MeshAccumulator,
  segment: RoadSegment,
  offsetA: number,
  offsetB: number,
  y: number,
  dash: number,
  gap: number,
  maxStep: number,
  startS = 0,
  endS = segment.lengthMeters,
): void {
  const period = dash + gap;
  for (let s = startS; s < endS; s += period) {
    const end = Math.min(s + dash, endS);
    ribbon(acc, segment, s, end, offsetA, offsetB, y, maxStep);
  }
}

/**
 * A junction pad that joins two east-west highway arms and nothing else: the tunnel's pads and the two portal pads. Its
 * width is the highway's, so it is drawn as a straight continuation of the highway, not as a city crossing.
 */
function isHighwayThroughPad(segment: RoadSegment): boolean {
  if (segment.kind !== 'junction' || !segment.junction) return false;
  if (Math.abs(segment.roadWidthMeters / 2 - HIGHWAY_ROAD_HALF_WIDTH_METERS) > 1e-6) return false;
  return segment.ports.length === 2 && segment.ports.every((port) => port.id === 'east' || port.id === 'west');
}

/** A straight strip along x, from x0 to x1, between z offsets zA and zB, at height y. */
function straightStrip(acc: MeshAccumulator, x0: number, x1: number, zA: number, zB: number, y: number): void {
  acc.addQuad({ x: x0, y, z: zA }, { x: x1, y, z: zA }, { x: x1, y, z: zB }, { x: x0, y, z: zB }, UP);
}

/** Dashes along x, from x0 to x1, with the highway's dash length and gap. */
function straightDashes(
  acc: MeshAccumulator,
  x0: number,
  x1: number,
  zA: number,
  zB: number,
  y: number,
  dash: number,
  gap: number,
): void {
  for (let x = x0; x < x1; x += dash + gap) straightStrip(acc, x, Math.min(x + dash, x1), zA, zB, y);
}

function isRailSegment(segment: RoadSegment): boolean {
  return (segment.kind === 'straight' || segment.kind === 'arc') && segment.centerline !== null;
}

/** Which of a segment's ends meets a junction pad, by the explicit connection list. */
/**
 * Per-segment junction connections, computed once per network. Each street end is marked when it meets a junction.
 * Building this per segment was quadratic in the network size, so chunked builds share one copy.
 */
export interface PreparedRoadInput {
  readonly junctionEnds: ReadonlyMap<string, { start: boolean; end: boolean }>;
}

export function prepareRoadInput(network: RoadNetwork): PreparedRoadInput {
  const kindOf = new Map(network.segments.map((candidate) => [candidate.id, candidate.kind] as const));
  const junctionEnds = new Map<string, { start: boolean; end: boolean }>();
  for (const segment of network.segments) junctionEnds.set(segment.id, { start: false, end: false });
  for (const connection of network.connections) {
    const ends = [connection.a, connection.b];
    for (const mine of ends) {
      const other = ends.find((e) => e.segmentId !== mine.segmentId);
      const record = junctionEnds.get(mine.segmentId);
      if (!record || !other || kindOf.get(other.segmentId) !== 'junction') continue;
      if (mine.portId === 'start') record.start = true;
      if (mine.portId === 'end') record.end = true;
    }
  }
  return { junctionEnds };
}

export interface RoadMeshOptions {
  /** Build only these segments. Omitted means every segment (the whole-network build). */
  readonly emitIds?: ReadonlySet<string>;
  /** Static test blocks to emit. Omitted means the default set. Chunked builds pass the blocks they own. */
  readonly blocks?: readonly BlockInstance[];
  /** Precomputed junction ends. Omitted means computed for this call. */
  readonly prepared?: PreparedRoadInput;
}

/** Builds all road meshes. Deterministic. Call once per network, never per frame. */
export function buildRoadMeshData(network: RoadNetwork, options: RoadMeshOptions = {}): RoadMeshData {
  const steps = roadMeshDataSteps(network, options);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * The same build as buildRoadMeshData, as a sequence of steps: it yields before each emitted segment, so a caller can
 * spread a chunk's build over several frames. The final step's value is the result, identical to the synchronous build.
 */
export function* roadMeshDataSteps(network: RoadNetwork, options: RoadMeshOptions = {}): Generator<void, RoadMeshData, void> {
  const emit = options.emitIds;
  const prepared = options.prepared ?? prepareRoadInput(network);
  const asphalt = new MeshAccumulator();
  const dirt = new MeshAccumulator();
  const shoulders = new MeshAccumulator();
  const white = new MeshAccumulator();
  const yellow = new MeshAccumulator();
  const rails = new MeshAccumulator();
  const posts: PostInstance[] = [];

  const cfg = ROAD_NETWORK_CONFIG;
  const maxStep = cfg.maxSampleSpacingMeters;

  for (const segment of network.segments) {
    if (emit && !emit.has(segment.id)) continue;
    yield;
    // Each segment has its own cross-section: a highway has more lanes than a city street.
    const roadHalf = segment.roadWidthMeters / 2;
    const boundaryHalf = segment.boundaryHalfWidthMeters;
    const laneWidth = segment.laneWidthMeters;
    if (segment.kind === 'junction' && segment.junction) {
      const c = segment.junction.centre;
      const h = segment.junction.halfSizeMeters;
      if (isHighwayThroughPad(segment)) {
        // A highway pad that joins two east-west highway arms, including the tunnel's pads and the portal pads. It is a
        // straight continuation of the highway, so its outer band (road edge to boundary) is the highway shoulder, with a
        // guardrail on each long edge, and its lane lines run straight through. Visual only: the drivable region
        // (roadBoundary.ts) is still the pad square, so nothing here changes the physics.
        const x0 = c.x - h;
        const x1 = c.x + h;
        asphalt.addQuad(
          { x: x0, y: c.y, z: c.z - roadHalf },
          { x: x1, y: c.y, z: c.z - roadHalf },
          { x: x1, y: c.y, z: c.z + roadHalf },
          { x: x0, y: c.y, z: c.z + roadHalf },
          UP,
        );
        for (const side of [1, -1]) {
          const zRoad = c.z + side * roadHalf;
          const zEdge = c.z + side * h;
          shoulders.addQuad(
            { x: x0, y: c.y + cfg.shoulderYMeters, z: zRoad },
            { x: x1, y: c.y + cfg.shoulderYMeters, z: zRoad },
            { x: x1, y: c.y + cfg.shoulderYMeters, z: zEdge },
            { x: x0, y: c.y + cfg.shoulderYMeters, z: zEdge },
            UP,
          );
          // The guardrail stands on the pad's long edge, facing the road, as the highway's does on its boundary.
          const inward: Vec3 = { x: 0, y: 0, z: -side };
          rails.addQuad(
            { x: x0, y: c.y + cfg.guardrailBaseMeters, z: zEdge },
            { x: x0, y: c.y + cfg.guardrailHeightMeters, z: zEdge },
            { x: x1, y: c.y + cfg.guardrailHeightMeters, z: zEdge },
            { x: x1, y: c.y + cfg.guardrailBaseMeters, z: zEdge },
            inward,
          );
        }
        // Lane lines run straight through the pad, as they do on the highway: the double yellow centre, the white edge
        // lines, and the dashed dividers between same-direction lanes. Each is a straight strip along x.
        const markY = c.y + cfg.markingYMeters;
        const lw = cfg.lineWidthMeters;
        const edgeOffset = roadHalf - cfg.edgeLineInsetMeters;
        for (const side of [1, -1]) {
          const cy = side * cfg.centerLineOffsetMeters;
          straightStrip(yellow, x0, x1, c.z + cy - lw / 2, c.z + cy + lw / 2, markY);
          const ey = side * edgeOffset;
          straightStrip(white, x0, x1, c.z + ey - lw / 2, c.z + ey + lw / 2, markY);
          for (let k = 1; k < segment.laneCount / 2; k += 1) {
            const d = side * k * segment.laneWidthMeters;
            straightDashes(white, x0, x1, c.z + d - lw / 2, c.z + d + lw / 2, markY, cfg.dashLengthMeters, cfg.dashGapMeters);
          }
        }
        continue;
      }
      // The pad sits at the junction's own height. A junction is a single flat square.
      const sw: Vec3 = { x: c.x - h, y: c.y, z: c.z - h };
      const se: Vec3 = { x: c.x + h, y: c.y, z: c.z - h };
      const ne: Vec3 = { x: c.x + h, y: c.y, z: c.z + h };
      const nw: Vec3 = { x: c.x - h, y: c.y, z: c.z + h };
      asphalt.addQuad(sw, se, ne, nw, UP);
      // No barrier is drawn on a pad edge. The drivable boundary is still the pad square (roadBoundary.ts), so the car is
      // held to it; the kerb and the walk fill mark the corners instead.
      continue;
    }
    if (!isRailSegment(segment)) continue;
    const line = segment.centerline;
    if (!line) continue;
    const L = segment.lengthMeters;

    // Asphalt: centre to roadHalf, both sides (one ribbon from -roadHalf to +roadHalf).
    if (segment.surface === 'dirt') dirtRibbon(dirt, segment, roadHalf, maxStep);
    else ribbon(asphalt, segment, 0, L, -roadHalf, roadHalf, 0, maxStep);
    // Shoulders: from the road edge to the boundary, both sides, a little below the road.
    ribbon(shoulders, segment, 0, L, roadHalf, boundaryHalf, cfg.shoulderYMeters, maxStep);
    ribbon(shoulders, segment, 0, L, -boundaryHalf, -roadHalf, cfg.shoulderYMeters, maxStep);

    // Dirt has no paint. Its markings go to scratch buffers that are discarded.
    const paintWhite = segment.surface === 'dirt' ? new MeshAccumulator() : white;
    const paintYellow = segment.surface === 'dirt' ? new MeshAccumulator() : yellow;
    const markY = cfg.markingYMeters;
    const lw = cfg.lineWidthMeters;
    // Solid edge lines, inset from the road edge.
    const edge = roadHalf - cfg.edgeLineInsetMeters;
    ribbon(paintWhite, segment, 0, L, edge - lw / 2, edge + lw / 2, markY, maxStep);
    ribbon(paintWhite, segment, 0, L, -edge - lw / 2, -edge + lw / 2, markY, maxStep);
    // Dashed lane dividers between lanes of the same direction: one at each lane edge inside the road (a highway has two).
    for (let k = 1; k < segment.laneCount / 2; k += 1) {
      for (const divider of [k * laneWidth, -k * laneWidth]) {
        dashedRibbon(paintWhite, segment, divider - lw / 2, divider + lw / 2, markY, cfg.dashLengthMeters, cfg.dashGapMeters, maxStep);
      }
    }
    // Double yellow centre line: two solid lines either side of the centre.
    const c0 = cfg.centerLineOffsetMeters;
    ribbon(paintYellow, segment, 0, L, c0 - lw / 2, c0 + lw / 2, markY, maxStep);
    ribbon(paintYellow, segment, 0, L, -c0 - lw / 2, -c0 + lw / 2, markY, maxStep);

    // Direction arrows on the travel lane (+laneWidth), every arrowSpacing metres.
    for (let s = cfg.arrowFirstOffsetMeters; s < L - 3; s += cfg.arrowSpacingMeters) {
      const pose = sampleAtDistance(line, s);
      const f = { x: Math.sin(pose.heading), y: 0, z: Math.cos(pose.heading) };
      const centre = at(pose.point, pose.heading, laneWidth, cfg.arrowYMeters);
      // tip and back are on the road's centreline height. at() adds the arrow height to `back`, so it carries the height.
      const tip: Vec3 = { x: centre.x + f.x * 1.6, y: centre.y, z: centre.z + f.z * 1.6 };
      const back = { x: centre.x - f.x * 1.2, y: pose.point.y, z: centre.z - f.z * 1.2 };
      const left = at(back, pose.heading, -0.7, cfg.arrowYMeters);
      const right = at(back, pose.heading, 0.7, cfg.arrowYMeters);
      paintWhite.addTriangle(left, right, tip, UP);
    }

    // Guardrails on both outer edges (boundary), plus a cap at any terminal port.
    const railBase = cfg.guardrailBaseMeters;
    const railTop = cfg.guardrailHeightMeters;
    for (const side of [1, -1]) {
      const boundary = side * boundaryHalf;
      for (let i = 0; i < line.points.length - 1; i += 1) {
        const p0 = line.points[i];
        const p1 = line.points[i + 1];
        const h0 = line.headings[i] ?? 0;
        const h1 = line.headings[i + 1] ?? h0;
        if (!p0 || !p1) continue;
        // Inward normal: opposite the right-hand direction on the right edge, and along it on the left edge.
        const normal = { x: -side * Math.cos(h0), y: 0, z: side * Math.sin(h0) };
        rails.addQuad(
          at(p0, h0, boundary, railBase),
          at(p0, h0, boundary, railTop),
          at(p1, h1, boundary, railTop),
          at(p1, h1, boundary, railBase),
          normal,
        );
      }
    }
    for (const port of segment.ports) {
      if (!port.terminal) continue;
      // Travel heading into the dead end is the reverse of the outward direction.
      const h = Math.atan2(port.outward.x, port.outward.z) + Math.PI;
      const pivot = port.position;
      const n: Vec3 = { x: -port.outward.x, y: 0, z: -port.outward.z };
      rails.addQuad(
        at(pivot, h, -boundaryHalf, railBase),
        at(pivot, h, boundaryHalf, railBase),
        at(pivot, h, boundaryHalf, railTop),
        at(pivot, h, -boundaryHalf, railTop),
        n,
      );
    }

    // Stop lines on the inbound lanes, 1.5 m before the pad. Arms that end at the pad carry inbound traffic on the
    // positive (right) side. Arms that start at the pad carry it on the negative side. Lane directions never conflict.
    const junctionEnds = prepared.junctionEnds.get(segment.id) ?? { start: false, end: false };
    const stopDistance = cfg.stopLineDistanceMeters;
    const stopDepth = cfg.stopLineWidthMeters;
    if (junctionEnds.end) {
      const s0 = Math.max(0, L - stopDistance);
      const pose = sampleAtDistance(line, s0);
      crossBar(white, pose.point, pose.heading, 0, roadHalf, markY, stopDepth, UP);
    }
    if (junctionEnds.start) {
      const pose = sampleAtDistance(line, Math.min(L, stopDistance));
      crossBar(white, pose.point, pose.heading, -roadHalf, 0, markY, stopDepth, UP);
    }

    // Posts every guardrailPostSpacing metres along both edges.
    const spacing = cfg.guardrailPostSpacingMeters;
    for (let s = 0; s <= L + 1e-9; s += spacing) {
      const pose = sampleAtDistance(line, s);
      for (const side of [1, -1]) {
        const p = offsetPoint(pose.point, pose.heading, side * boundaryHalf);
        posts.push({ position: { x: p.x, y: p.y, z: p.z }, headingRadians: pose.heading });
      }
    }
  }

  // Start line across every lane, at the circuit start (z = 0). Its heading is S1's heading.
  const start = network.segments.find((segment) => segment.id === 'S1');
  if (start?.centerline && (!emit || emit.has('S1'))) {
    const startHalf = start.roadWidthMeters / 2;
    crossBar(white, start.ports[0]?.position ?? { x: 0, y: 0, z: 0 }, start.centerline.headings[0] ?? 0, -startHalf, startHalf, cfg.markingYMeters, 0.6, UP);
  }

  return {
    asphalt: asphalt.build(),
    dirt: dirt.build(),
    shoulders: shoulders.build(),
    markingsWhite: white.build(),
    markingsYellow: yellow.build(),
    guardrails: rails.build(),
    posts,
    blocks: options.blocks ? [...options.blocks] : ROAD_TEST_BLOCKS,
  };
}
