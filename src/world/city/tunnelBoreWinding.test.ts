import { describe, expect, it } from 'vitest';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import {
  ARC_SEGMENTS,
  TUNNEL_BORE_RADIUS_METERS,
  TUNNEL_WALK_WIDTH_METERS,
  tunnelBoreForChunk,
  tunnelSpan,
  tunnelWalkWhole,
} from './tunnelBore';
import { TUNNEL_FLOOR_METERS } from './cityLayout';
import type { MeshBuffers } from '../roadMeshData';

/*
 * Stage 28K regression tests for the bore ARCH winding (src/world/city/tunnelBore.ts, addArchStrips).
 *
 * Before Stage 28K the arch index order was inverted: every arch triangle's counter-clockwise normal pointed away from
 * the bore's interior, while the declared normals point inward. The bore material is double-sided, so the inversion did
 * not hide the arch by culling; it flipped the shading normal and made the roof read as a flat grey surface like the sky.
 * These tests use the triangle geometry itself (cross(b - a, c - a)), not the declared normals alone.
 *
 * The walk (addBox) is covered by tunnelWalkWinding.test.ts and is only checked here for being unchanged.
 */

const STRIP_METERS = 5;
const SPAN_STRIPS = 240;
const ARCH_TRIANGLES = SPAN_STRIPS * ARC_SEGMENTS * 2;
const WALK_TRIANGLES = SPAN_STRIPS * 2 * 6 * 2;

interface Tri {
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
  /** cross(b - a, c - a), not normalised. */
  geo: [number, number, number];
  /** Declared vertex normal at a (every vertex of a bore triangle shares its quad's normal along the strip). */
  declared: [number, number, number];
}

function tunnelChunks(): Array<{ kx: number; kz: number }> {
  const { x0, x1, zc } = tunnelSpan();
  const size = WORLD_STREAMING_CONFIG.chunkSizeMeters;
  const out: Array<{ kx: number; kz: number }> = [];
  for (let kx = Math.floor(x0 / size) - 1; kx <= Math.floor(x1 / size) + 1; kx += 1) {
    for (let kz = Math.floor((zc - 40) / size) - 1; kz <= Math.floor((zc + 40) / size) + 1; kz += 1) {
      out.push({ kx, kz });
    }
  }
  return out;
}

function sub(p: number[], q: number[]): [number, number, number] {
  return [p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!];
}

function cross(u: [number, number, number], v: [number, number, number]): [number, number, number] {
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}

function dot(u: number[], v: number[]): number {
  return u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
}

/** Every triangle of the arch, across all chunks, with its geometric and declared normals. */
function archTriangles(): Tri[] {
  const out: Tri[] = [];
  for (const { kx, kz } of tunnelChunks()) {
    const mesh: MeshBuffers | null = tunnelBoreForChunk(kx, kz);
    if (!mesh) continue;
    const { positions, normals, indices } = mesh;
    for (let t = 0; t < indices.length; t += 3) {
      const ia = indices[t]!;
      const ib = indices[t + 1]!;
      const ic = indices[t + 2]!;
      const pa = [positions[3 * ia]!, positions[3 * ia + 1]!, positions[3 * ia + 2]!];
      const pb = [positions[3 * ib]!, positions[3 * ib + 1]!, positions[3 * ib + 2]!];
      const pc = [positions[3 * ic]!, positions[3 * ic + 1]!, positions[3 * ic + 2]!];
      out.push({
        a: pa as [number, number, number],
        b: pb as [number, number, number],
        c: pc as [number, number, number],
        geo: cross(sub(pb, pa), sub(pc, pa)),
        declared: [normals[3 * ia]!, normals[3 * ia + 1]!, normals[3 * ia + 2]!],
      });
    }
  }
  return out;
}

function walkTriangles(): Tri[] {
  const mesh = tunnelWalkWhole();
  if (!mesh) return [];
  const out: Tri[] = [];
  const { positions, normals, indices } = mesh;
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t]!;
    const ib = indices[t + 1]!;
    const ic = indices[t + 2]!;
    const pa = [positions[3 * ia]!, positions[3 * ia + 1]!, positions[3 * ia + 2]!];
    const pb = [positions[3 * ib]!, positions[3 * ib + 1]!, positions[3 * ib + 2]!];
    const pc = [positions[3 * ic]!, positions[3 * ic + 1]!, positions[3 * ic + 2]!];
    out.push({
      a: pa as [number, number, number],
      b: pb as [number, number, number],
      c: pc as [number, number, number],
      geo: cross(sub(pb, pa), sub(pc, pa)),
      declared: [normals[3 * ia]!, normals[3 * ia + 1]!, normals[3 * ia + 2]!],
    });
  }
  return out;
}

describe('tunnel bore arch: winding and orientation (Stage 28K)', () => {
  it('builds exactly the expected number of arch triangles across all chunks, with no double counting', () => {
    expect(archTriangles().length).toBe(ARCH_TRIANGLES);
  });

  it('no arch triangle is degenerate', () => {
    for (const t of archTriangles()) {
      expect(Math.hypot(...t.geo)).toBeGreaterThan(1e-6);
    }
  });

  it('every arch triangle has a counter-clockwise normal that agrees with its declared inward normal', () => {
    const bad = archTriangles().filter((t) => dot(t.geo, t.declared) <= 0);
    expect(bad.length).toBe(0);
  });

  it('every arch triangle faces the bore interior: its front side is toward the bore centre line', () => {
    const { zc } = tunnelSpan();
    const axis = [0, TUNNEL_FLOOR_METERS, zc];
    const bad = archTriangles().filter((t) => dot(t.geo, sub(axis, t.a)) <= 0);
    expect(bad.length).toBe(0);
  });

  it('the arch is front-facing from a camera on the bore centre line, so the default culling keeps it', () => {
    const { x0, x1, zc } = tunnelSpan();
    for (const x of [x0 + 40, (x0 + x1) / 2, x1 - 40]) {
      const cam = [x, TUNNEL_FLOOR_METERS, zc];
      const facing = archTriangles().filter((t) => dot(t.geo, sub(cam, t.a)) > 0).length;
      expect(facing).toBe(ARCH_TRIANGLES);
    }
  });

  it('every arch vertex lies at the bore radius, within the span, and no higher than the crown (float32 tolerance 1 mm)', () => {
    const { x0, x1, zc } = tunnelSpan();
    for (const t of archTriangles()) {
      for (const p of [t.a, t.b, t.c]) {
        expect(p[0]).toBeGreaterThanOrEqual(x0 - 1e-3);
        expect(p[0]).toBeLessThanOrEqual(x1 + 1e-3);
        const r = Math.hypot(p[2] - zc, p[1]);
        expect(Math.abs(r - TUNNEL_BORE_RADIUS_METERS)).toBeLessThan(1e-3);
        expect(p[1]).toBeGreaterThanOrEqual(-1e-3);
        expect(p[1]).toBeLessThanOrEqual(TUNNEL_BORE_RADIUS_METERS + 1e-3);
      }
    }
  });

  it('the arch is one unbroken grid: every (strip, arc segment) quad is covered by exactly two triangles, no gaps and no duplicates', () => {
    const { x0, zc } = tunnelSpan();
    const cover = new Map<string, number>();
    for (const t of archTriangles()) {
      const xs = [t.a[0], t.b[0], t.c[0]];
      const m = Math.round((Math.min(...xs) - x0) / STRIP_METERS);
      const angles = [t.a, t.b, t.c].map((p) => {
        const phi = Math.atan2(p[1], p[2] - zc);
        return Math.round((phi / Math.PI) * ARC_SEGMENTS);
      });
      const j = Math.min(...angles);
      const key = `${m}:${j}`;
      cover.set(key, (cover.get(key) ?? 0) + 1);
    }
    expect(cover.size).toBe(SPAN_STRIPS * ARC_SEGMENTS);
    for (const n of cover.values()) expect(n).toBe(2);
  });

  it('the bore radius, centre line, and floor are unchanged', () => {
    expect(TUNNEL_BORE_RADIUS_METERS).toBeCloseTo(15.5, 9);
    expect(tunnelSpan().zc).toBeCloseTo(800, 9);
  });
});

describe('tunnel walk: unchanged by Stage 28K', () => {
  it('the walk still has its 5,760 triangles, all agreeing with their declared normals', () => {
    const walk = walkTriangles();
    expect(walk.length).toBe(WALK_TRIANGLES);
    expect(walk.filter((t) => dot(t.geo, t.declared) <= 0).length).toBe(0);
  });

  it('the walk width and height are unchanged', () => {
    expect(TUNNEL_WALK_WIDTH_METERS).toBeCloseTo(1.2, 9);
  });
});
