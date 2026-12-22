import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Matrix4, Vector3 } from 'three';
import { ROAD_NETWORK_CONFIG } from '../config/roadConfig';
import { buildCityNetwork } from '../world/city/cityNetwork';
import { buildRoadMeshData, prepareRoadInput, type MeshBuffers, type PostInstance } from '../world/roadMeshData';
import { offsetPoint, sampleAtDistance } from '../world/roadGeometry';
import type { RoadSegment } from '../world/roadTypes';
import { postMatrices, POST_HEIGHT_METERS, POST_SIZE_METERS } from './roadRenderShared';

/*
 * Guardrail post placement. Every test runs the production buildRoadMeshData and postMatrices on the city network, one
 * segment at a time, and reads the rail panels from the same build. The scene chain (SimRoot scale z -1, chunk group
 * position x and z) is built from three.js objects, so the world transform is the one the renderer uses.
 */

const network = buildCityNetwork();
const prepared = prepareRoadInput(network);
const SPACING = ROAD_NETWORK_CONFIG.guardrailPostSpacingMeters;
const RAIL_BASE = ROAD_NETWORK_CONFIG.guardrailBaseMeters;
const TOL = 1e-6;

interface SegmentPosts {
  readonly seg: RoadSegment;
  readonly guardrails: MeshBuffers;
  readonly posts: readonly PostInstance[];
  readonly matrices: readonly Matrix4[];
  /** Station (metres along the centreline) and side (+1 right, -1 left) of each post, in production order. */
  readonly stations: readonly { readonly s: number; readonly side: 1 | -1 }[];
}

function postsOf(id: string): SegmentPosts {
  const seg = network.segments.find((candidate) => candidate.id === id);
  if (!seg?.centerline) throw new Error(`no centreline for ${id}`);
  const data = buildRoadMeshData(network, { emitIds: new Set([id]), blocks: [], prepared });
  const stations: { s: number; side: 1 | -1 }[] = [];
  for (let s = 0; s <= seg.lengthMeters + 1e-9; s += SPACING) {
    stations.push({ s, side: 1 }, { s, side: -1 });
  }
  expect(data.posts.length).toBe(stations.length);
  return { seg, guardrails: data.guardrails, posts: data.posts, matrices: postMatrices(data.posts), stations };
}

/** Road surface height at a station: the production centreline sampler (the same one the rails and posts use). */
function roadYAt(sp: SegmentPosts, s: number): number {
  return sampleAtDistance(sp.seg.centerline!, s).point.y;
}

/**
 * The scene chain above the posts, as mounted in production: SimRoot (scale [1, 1, -1]), then the streamed chunk group
 * (position [x, 0, z]). The floating origin also sets only x and z on the world root (worldOrigin.ts).
 */
function sceneChain(offsetX = 0, offsetZ = 0): Group {
  const simRoot = new Group();
  simRoot.scale.set(1, 1, -1);
  const chunk = new Group();
  chunk.position.set(offsetX, 0, offsetZ);
  simRoot.add(chunk);
  simRoot.updateMatrixWorld(true);
  return chunk;
}

const postBox = new BoxGeometry(POST_SIZE_METERS, POST_HEIGHT_METERS, POST_SIZE_METERS);

/** World-space vertical extent of one post: every vertex of the production box, through the full transform. */
function worldPost(chunk: Group, instance: Matrix4): { base: number; centre: number; top: number } {
  const m = new Matrix4().multiplyMatrices(chunk.matrixWorld, instance);
  const positions = postBox.getAttribute('position');
  let base = Infinity;
  let top = -Infinity;
  const v = new Vector3();
  for (let i = 0; i < positions.count; i += 1) {
    v.fromBufferAttribute(positions, i).applyMatrix4(m);
    base = Math.min(base, v.y);
    top = Math.max(top, v.y);
  }
  const centre = new Vector3(0, 0, 0).applyMatrix4(m).y;
  return { base, centre, top };
}

/**
 * Rail base and top at a station, read from the segment's own rail quads. A quad is six production vertices with two
 * horizontal ends: one at centreline point i and one at point i+1, offset to the boundary. Vertices are grouped by
 * their nearer end, so the result does not depend on the order addQuad writes them (it may reorder to fix winding).
 */
function railAt(sp: SegmentPosts, s: number, side: 1 | -1): { base: number; top: number; x: number; z: number } {
  const line = sp.seg.centerline!;
  const n = line.points.length;
  const boundary = side * sp.seg.boundaryHalfWidthMeters;
  let i = 0;
  while (i < n - 2 && (line.s[i + 1] ?? 0) <= s) i += 1;
  const q = (side === 1 ? 0 : n - 1) + i;
  const g = sp.guardrails;
  const verts = [0, 1, 2, 3, 4, 5].map((k) => ({
    x: g.positions[3 * (6 * q + k)]!,
    y: g.positions[3 * (6 * q + k) + 1]!,
    z: g.positions[3 * (6 * q + k) + 2]!,
  }));
  const pA = offsetPoint(line.points[i]!, line.headings[i] ?? 0, boundary);
  const pB = offsetPoint(line.points[i + 1]!, line.headings[i + 1] ?? 0, boundary);
  const onA = verts.filter((v) => Math.hypot(v.x - pA.x, v.z - pA.z) < Math.hypot(v.x - pB.x, v.z - pB.z));
  const onB = verts.filter((v) => !onA.includes(v));
  expect(onA.length).toBeGreaterThanOrEqual(2);
  expect(onB.length).toBeGreaterThanOrEqual(2);
  const s0 = line.s[i] ?? 0;
  const s1 = line.s[i + 1] ?? s0;
  const t = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
  const lerp = (p: number, r: number) => p + (r - p) * t;
  const mean = (list: typeof verts, key: 'x' | 'z') => list.reduce((sum, v) => sum + v[key], 0) / list.length;
  const minY = (list: typeof verts) => Math.min(...list.map((v) => v.y));
  const maxY = (list: typeof verts) => Math.max(...list.map((v) => v.y));
  return {
    base: lerp(minY(onA), minY(onB)),
    top: lerp(maxY(onA), maxY(onB)),
    x: lerp(mean(onA, 'x'), mean(onB, 'x')),
    z: lerp(mean(onA, 'z'), mean(onB, 'z')),
  };
}

/** Indices of posts whose sim-space z lies in a window (the brief's approach and crest windows). */
function inWindow(sp: SegmentPosts, z0: number, z1: number): number[] {
  const out: number[] = [];
  sp.posts.forEach((p, i) => {
    if (p.position.z >= z0 - TOL && p.position.z <= z1 + TOL) out.push(i);
  });
  return out;
}

describe('guardrail posts: vertical placement', () => {
  it('flat street: posts stand on the ground plane, exactly as before', () => {
    const sp = postsOf('H--6--6');
    const chunk = sceneChain();
    expect(sp.posts.length).toBeGreaterThan(50);
    sp.posts.forEach((post, i) => {
      expect(roadYAt(sp, sp.stations[i]!.s)).toBe(0);
      expect(sp.matrices[i]!.elements[13]).toBe(POST_HEIGHT_METERS / 2);
      const w = worldPost(chunk, sp.matrices[i]!);
      expect(w.base).toBeCloseTo(0, 9);
      expect(w.top).toBeCloseTo(POST_HEIGHT_METERS, 9);
      expect(post.position.y).toBe(0);
    });
  });

  it('V-7-5 south approach: post base and top follow the lower road', () => {
    const sp = postsOf('V-7-5');
    const chunk = sceneChain();
    const idx = inWindow(sp, 610.2, 625);
    expect(idx.length).toBeGreaterThan(0);
    for (const i of idx) {
      const road = roadYAt(sp, sp.stations[i]!.s);
      // Measured in Stage 28U: the six posts in this window stand on road heights 11.691 m (z 610.2) to 12.563 m (z 622.2).
      expect(road).toBeGreaterThan(11.6);
      expect(road).toBeLessThan(12.6);
      const w = worldPost(chunk, sp.matrices[i]!);
      expect(w.base).toBeCloseTo(road, 6);
      expect(w.top - w.base).toBeCloseTo(POST_HEIGHT_METERS, 6);
    }
  });

  it('V-7-5 crest (z ≈ 700): posts follow the full embankment profile', () => {
    const sp = postsOf('V-7-5');
    const chunk = sceneChain();
    const idx = inWindow(sp, 695, 705);
    expect(idx.length).toBeGreaterThan(0);
    for (const i of idx) {
      const road = roadYAt(sp, sp.stations[i]!.s);
      expect(road).toBeGreaterThan(16.5);
      const w = worldPost(chunk, sp.matrices[i]!);
      expect(w.base).toBeCloseTo(road, 6);
      expect(w.top).toBeCloseTo(road + POST_HEIGHT_METERS, 6);
    }
  });

  it('V-7-5 north approach: posts follow the higher endpoint region', () => {
    const sp = postsOf('V-7-5');
    const chunk = sceneChain();
    const idx = inWindow(sp, 775, 789.8);
    expect(idx.length).toBeGreaterThan(0);
    for (const i of idx) {
      const road = roadYAt(sp, sp.stations[i]!.s);
      expect(road).toBeGreaterThan(18.0);
      const w = worldPost(chunk, sp.matrices[i]!);
      expect(w.base).toBeCloseTo(road, 6);
    }
  });

  it('graded street and launch spur: posts follow the profile and never fall behind the road', () => {
    for (const id of ['H-6-5', 'L-7-6']) {
      const sp = postsOf(id);
      const chunk = sceneChain();
      let highest = -Infinity;
      sp.posts.forEach((_, i) => {
        const road = roadYAt(sp, sp.stations[i]!.s);
        highest = Math.max(highest, road);
        const w = worldPost(chunk, sp.matrices[i]!);
        expect(w.base).toBeGreaterThanOrEqual(road - TOL);
        expect(w.base).toBeCloseTo(road, 6);
      });
      expect(highest).toBeGreaterThan(10);
    }
  });

  it('elevated constant-height deck: posts stand on the deck', () => {
    const sp = postsOf('H-8-6-M');
    const chunk = sceneChain();
    const road = roadYAt(sp, 0);
    expect(road).toBeCloseTo(27, 6);
    sp.matrices.forEach((matrix) => {
      expect(worldPost(chunk, matrix).base).toBeCloseTo(road, 6);
    });
  });
});

describe('guardrail posts: alignment and placement', () => {
  it('each V-7-5 post spans its rail panel vertically, base set RAIL_BASE below the rail base', () => {
    const sp = postsOf('V-7-5');
    const chunk = sceneChain();
    sp.posts.forEach((post, i) => {
      const station = sp.stations[i]!;
      const rail = railAt(sp, station.s, station.side);
      expect(Math.hypot(post.position.x - rail.x, post.position.z - rail.z)).toBeLessThan(0.01);
      const w = worldPost(chunk, sp.matrices[i]!);
      expect(w.base).toBeLessThanOrEqual(rail.base + TOL);
      expect(w.top).toBeGreaterThanOrEqual(rail.top - TOL);
      // The rail base is RAIL_BASE above the road surface; the post base is on the road surface.
      // Rail buffers are Float32: at a height near 12 m the rounding is about 5e-7, so compare to 5 decimals.
      expect(rail.base - w.base).toBeCloseTo(RAIL_BASE, 5);
    });
  });

  it('horizontal placement: each post sits on the boundary at the existing offset from the centreline', () => {
    const sp = postsOf('V-7-5');
    expect(sp.seg.boundaryHalfWidthMeters).toBeCloseTo(10.2, 1);
    sp.posts.forEach((post, i) => {
      const station = sp.stations[i]!;
      const pose = sampleAtDistance(sp.seg.centerline!, station.s);
      const expected = offsetPoint(pose.point, pose.heading, station.side * sp.seg.boundaryHalfWidthMeters);
      expect(Math.hypot(post.position.x - expected.x, post.position.z - expected.z)).toBeLessThan(TOL);
    });
  });

  it('instance structure: count, unit scale, yaw, height and spacing are preserved', () => {
    const sp = postsOf('V-7-5');
    const chunk = sceneChain();
    expect(sp.matrices.length).toBe(sp.posts.length);
    sp.matrices.forEach((matrix, i) => {
      const e = matrix.elements;
      expect(Math.hypot(e[0]!, e[1]!, e[2]!)).toBeCloseTo(1, 12);
      expect(Math.hypot(e[4]!, e[5]!, e[6]!)).toBeCloseTo(1, 12);
      expect(Math.hypot(e[8]!, e[9]!, e[10]!)).toBeCloseTo(1, 12);
      // Yaw only: the box's x axis points along (cos h, 0, -sin h).
      const h = sp.posts[i]!.headingRadians;
      expect(e[0]!).toBeCloseTo(Math.cos(h), 12);
      expect(e[2]!).toBeCloseTo(-Math.sin(h), 12);
      const w = worldPost(chunk, matrix);
      expect(w.top - w.base).toBeCloseTo(POST_HEIGHT_METERS, 9);
    });
    // Consecutive posts on one side are one spacing apart along the road.
    for (let i = 0; i + 2 < sp.posts.length; i += 2) {
      const a = sp.posts[i]!.position;
      const b = sp.posts[i + 2]!.position;
      expect(Math.abs(Math.hypot(a.x - b.x, a.z - b.z) - SPACING)).toBeLessThan(0.05);
    }
  });

  it('parent-transform safety: a chunk offset in x and z does not change the post height', () => {
    const sp = postsOf('V-7-5');
    const plain = sceneChain(0, 0);
    const offset = sceneChain(1234.5, -678.9);
    sp.matrices.forEach((matrix, i) => {
      const a = worldPost(plain, matrix);
      const b = worldPost(offset, matrix);
      expect(b.base).toBeCloseTo(a.base, 9);
      expect(b.top).toBeCloseTo(a.top, 9);
      // Applied once: the base is the road height itself, not the road height plus a second copy of it.
      expect(a.base).toBeCloseTo(roadYAt(sp, sp.stations[i]!.s), 6);
    });
  });
});
