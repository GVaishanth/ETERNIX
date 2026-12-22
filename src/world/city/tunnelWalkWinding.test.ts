import { describe, expect, it } from 'vitest';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { TUNNEL_WALK_HEIGHT_METERS, TUNNEL_WALK_WIDTH_METERS, tunnelSpan, tunnelWalkForChunk, tunnelWalkWhole } from './tunnelBore';
import type { MeshBuffers } from '../roadMeshData';

/*
 * Triangle winding of the tunnel walks. A face is front-facing when its counter-clockwise order, seen from the viewer,
 * gives a normal that agrees with the declared vertex normal. The default material draws only front faces, so a walk
 * face wound the wrong way is culled. These checks use the triangle geometry itself, not the declared normals alone.
 */

const STRIP_METERS = 5;
const SPAN_STRIPS = 240;
const SIDE_Z = { inner: 13.8, outer: 15.0 };

interface Tri {
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
  /** Geometric normal: cross(b - a, c - a), not normalised. */
  geo: [number, number, number];
  /** Declared normal at vertex a (every vertex of a face shares it). */
  declared: [number, number, number];
}

function vertexAt(m: MeshBuffers, v: number): [number, number, number] {
  return [m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!];
}

function declaredAt(m: MeshBuffers, v: number): [number, number, number] {
  return [m.normals[v * 3]!, m.normals[v * 3 + 1]!, m.normals[v * 3 + 2]!];
}

function trianglesOf(m: MeshBuffers): Tri[] {
  const out: Tri[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const ia = m.indices[t]!;
    const ib = m.indices[t + 1]!;
    const ic = m.indices[t + 2]!;
    const a = vertexAt(m, ia);
    const b = vertexAt(m, ib);
    const c = vertexAt(m, ic);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const geo: [number, number, number] = [
      e1[1]! * e2[2]! - e1[2]! * e2[1]!,
      e1[2]! * e2[0]! - e1[0]! * e2[2]!,
      e1[0]! * e2[1]! - e1[1]! * e2[0]!,
    ];
    out.push({ a, b, c, geo, declared: declaredAt(m, ia) });
  }
  return out;
}

function dot(p: [number, number, number], q: [number, number, number]): number {
  return p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
}

function length(p: [number, number, number]): number {
  return Math.hypot(p[0], p[1], p[2]);
}

/** A face's declared axis: the component of its declared normal with the largest magnitude. */
function axisOf(n: [number, number, number]): 'x' | 'y' | 'z' {
  const ax = Math.abs(n[0]);
  const ay = Math.abs(n[1]);
  const az = Math.abs(n[2]);
  if (ay >= ax && ay >= az) return 'y';
  return az >= ax ? 'z' : 'x';
}

const walk = tunnelWalkWhole();
if (!walk) throw new Error('the tunnel walk must exist');
const tris = trianglesOf(walk);
const { x0, x1, zc } = tunnelSpan();

describe('tunnel walk winding', () => {
  it('every triangle agrees with its declared normal (the whole walk)', () => {
    const wrong = tris.filter((t) => dot(t.geo, t.declared) <= 0);
    expect(wrong.length).toBe(0);
    expect(tris.length).toBe(SPAN_STRIPS * 24);
  });

  it('top faces point up: triangle orientation and declared normal are both +y', () => {
    const top = tris.filter((t) => axisOf(t.declared) === 'y' && t.declared[1] > 0);
    expect(top.length).toBe(SPAN_STRIPS * 4);
    for (const t of top) {
      expect(t.geo[1]).toBeGreaterThan(0);
      expect(t.declared[1]).toBeGreaterThan(0);
      for (const p of [t.a, t.b, t.c]) expect(p[1]).toBeCloseTo(TUNNEL_WALK_HEIGHT_METERS, 9);
    }
  });

  it('bottom faces point down: triangle orientation and declared normal are both -y', () => {
    const bottom = tris.filter((t) => axisOf(t.declared) === 'y' && t.declared[1] < 0);
    expect(bottom.length).toBe(SPAN_STRIPS * 4);
    for (const t of bottom) {
      expect(t.geo[1]).toBeLessThan(0);
      expect(t.declared[1]).toBeLessThan(0);
      for (const p of [t.a, t.b, t.c]) expect(p[1]).toBeCloseTo(0, 9);
    }
  });

  it('side faces keep their orientation: each z face points away from its wall, and each x face away from its strip', () => {
    const zFaces = tris.filter((t) => axisOf(t.declared) === 'z');
    expect(zFaces.length).toBe(SPAN_STRIPS * 8);
    for (const t of zFaces) {
      // The side walls are the inner face (13.8 from the centre line) and the outer face (15.0). An inner face faces the
      // road (towards the centre line); an outer face faces away from it.
      const z = t.a[2];
      const offset = Math.abs(z - zc);
      // Float32 positions: compare with a 1 mm tolerance.
      const awayFromCentre = Math.sign(z - zc) * t.declared[2] > 0;
      if (Math.abs(offset - SIDE_Z.outer) < 1e-3) expect(awayFromCentre).toBe(true);
      else if (Math.abs(offset - SIDE_Z.inner) < 1e-3) expect(awayFromCentre).toBe(false);
      else throw new Error(`unexpected side face at z=${z}`);
      expect(t.geo[2] * t.declared[2]).toBeGreaterThan(0);
    }
    const xFaces = tris.filter((t) => axisOf(t.declared) === 'x');
    expect(xFaces.length).toBe(SPAN_STRIPS * 8);
    for (const t of xFaces) {
      expect(t.geo[0] * t.declared[0]).toBeGreaterThan(0);
    }
  });

  it('no triangle is degenerate', () => {
    for (const t of tris) expect(length(t.geo)).toBeGreaterThan(1e-9);
  });

  it('strip count, both sides, dimensions, and span are unchanged', () => {
    const xs = new Set<number>();
    const ys = new Set<number>();
    const zs = new Set<number>();
    for (let v = 0; v < walk.vertexCount; v += 1) {
      const [x, y, z] = vertexAt(walk, v);
      xs.add(Number(x.toFixed(3)));
      ys.add(Number(y.toFixed(3)));
      zs.add(Number(z.toFixed(3)));
    }
    const xa = [...xs].sort((p, q) => p - q);
    expect(xa.length).toBe(SPAN_STRIPS + 1);
    expect(xa[0]).toBe(x0);
    expect(xa[xa.length - 1]).toBe(x1);
    for (let k = 1; k < xa.length; k += 1) expect(xa[k]! - xa[k - 1]!).toBeCloseTo(STRIP_METERS, 2);
    expect([...ys].sort((p, q) => p - q)).toEqual([0, TUNNEL_WALK_HEIGHT_METERS]);
    expect([...zs].sort((p, q) => p - q)).toEqual([zc - SIDE_Z.outer, zc - SIDE_Z.inner, zc + SIDE_Z.inner, zc + SIDE_Z.outer]);
    expect(SIDE_Z.outer - SIDE_Z.inner).toBeCloseTo(TUNNEL_WALK_WIDTH_METERS, 9);
  });

  it('every index is in range, and no two triangles are the same surface facing the same way', () => {
    for (const i of walk.indices) expect(i).toBeLessThan(walk.vertexCount);
    // Adjacent strips share their end faces: those are back-to-back (opposite declared normals), buried in the walk, and
    // kept as they are. A duplicate is the same triangle with the same facing.
    const seen = new Set<string>();
    for (const t of tris) {
      const pos = [t.a, t.b, t.c].map((p) => p.map((n) => n.toFixed(2)).join(',')).sort().join('|');
      const facing = t.declared.map((n) => Math.sign(Math.round(n * 10))).join(',');
      const key = `${pos}#${facing}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('the chunk pieces together cover exactly the whole walk, with no strip drawn twice', () => {
    const chunkSize = WORLD_STREAMING_CONFIG.chunkSizeMeters;
    const first = chunkOfPoint(x0, zc, chunkSize);
    const last = chunkOfPoint(x1 - 1e-6, zc, chunkSize);
    let triangles = 0;
    for (let kx = first.kx; kx <= last.kx; kx += 1) {
      const piece = tunnelWalkForChunk(kx, first.kz);
      if (piece) triangles += piece.triangleCount;
    }
    expect(triangles).toBe(walk.triangleCount);
  });
});
