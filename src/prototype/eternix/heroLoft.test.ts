import { describe, expect, it } from 'vitest';
import { buildLoft, sampleCurve, type Curve, type LoftSpec } from './heroLoft';

const flat: Curve = { z: [0, 2], v: [1, 1] };
const ramp: Curve = { z: [0, 1, 2], v: [0, 1, 2] };
const humped: Curve = { z: [0, 1, 2], v: [0, 1, 0] };

function spec(overrides: Partial<LoftSpec> = {}): LoftSpec {
  return {
    zRear: 0,
    zFront: 2,
    bottom: { z: [0, 2], v: [0, 0] },
    top: { z: [0, 2], v: [1, 1] },
    halfWidth: { z: [0, 1, 2], v: [0.5, 0.8, 0.5] },
    stations: 12,
    ringSegments: 16,
    exponent: 2.6,
    ...overrides,
  };
}

function triangle(positions: readonly number[], indices: readonly number[], t: number): [number[], number[], number[]] {
  const point = (i: number): number[] => [positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0];
  return [point(indices[t * 3] ?? 0), point(indices[t * 3 + 1] ?? 0), point(indices[t * 3 + 2] ?? 0)];
}

function faceNormal(a: number[], b: number[], c: number[]): number[] {
  const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
  const v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
  return [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
}

describe('sampleCurve', () => {
  it('returns the control values at the knots', () => {
    expect(sampleCurve(ramp, 0)).toBeCloseTo(0, 9);
    expect(sampleCurve(ramp, 1)).toBeCloseTo(1, 9);
    expect(sampleCurve(ramp, 2)).toBeCloseTo(2, 9);
  });

  it('is flat for a flat curve and clamps outside its range', () => {
    expect(sampleCurve(flat, 0.7)).toBeCloseTo(1, 9);
    expect(sampleCurve(ramp, -5)).toBeCloseTo(0, 9);
    expect(sampleCurve(ramp, 9)).toBeCloseTo(2, 9);
  });

  it('does not overshoot a monotone ramp', () => {
    for (let z = 0; z <= 2; z += 0.05) {
      const value = sampleCurve(ramp, z);
      expect(value).toBeGreaterThanOrEqual(-1e-9);
      expect(value).toBeLessThanOrEqual(2 + 1e-9);
    }
  });

  it('peaks between knots for a hump, without going above the peak control value', () => {
    let max = -Infinity;
    for (let z = 0; z <= 2; z += 0.01) max = Math.max(max, sampleCurve(humped, z));
    expect(max).toBeGreaterThan(0.9);
    expect(max).toBeLessThanOrEqual(1.05);
  });

  it('rejects an empty curve', () => {
    expect(() => sampleCurve({ z: [], v: [] }, 0)).toThrow();
  });
});

describe('buildLoft', () => {
  it('produces finite vertices and in-range indices', () => {
    const mesh = buildLoft(spec());
    expect(mesh.positions.every((value) => Number.isFinite(value))).toBe(true);
    expect(mesh.positions.length / 3).toBe(12 * 16 + 2);
    expect(mesh.indices.every((index) => index >= 0 && index < mesh.positions.length / 3)).toBe(true);
    expect(mesh.indices.length % 3).toBe(0);
  });

  it('has a side made of two triangles per quad, and caps with one triangle per segment', () => {
    const mesh = buildLoft(spec());
    expect(mesh.sideTriangleCount).toBe(2 * (12 - 1) * 16);
    expect(mesh.indices.length / 3).toBe(mesh.sideTriangleCount + 2 * 16);
  });

  it('spans exactly the requested length and the expected width and height', () => {
    const mesh = buildLoft(spec());
    const zs = mesh.positions.filter((_, index) => index % 3 === 2);
    const xs = mesh.positions.filter((_, index) => index % 3 === 0);
    const ys = mesh.positions.filter((_, index) => index % 3 === 1);
    expect(Math.min(...zs)).toBeCloseTo(0, 9);
    expect(Math.max(...zs)).toBeCloseTo(2, 9);
    expect(Math.max(...xs)).toBeCloseTo(0.8, 1);
    expect(Math.min(...xs)).toBeCloseTo(-0.8, 1);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1e-9);
    expect(Math.max(...ys)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('is symmetric across x', () => {
    const mesh = buildLoft(spec());
    const xs = mesh.positions.filter((_, index) => index % 3 === 0);
    const max = Math.max(...xs);
    const min = Math.min(...xs);
    expect(max + min).toBeCloseTo(0, 9);
  });

  it('winds every side face outward, away from the centre line', () => {
    const shape = spec();
    const mesh = buildLoft(shape);
    for (let t = 0; t < mesh.sideTriangleCount; t += 1) {
      const [a, b, c] = triangle(mesh.positions, mesh.indices, t);
      const normal = faceNormal(a!, b!, c!);
      const centroid = [(a![0]! + b![0]! + c![0]!) / 3, (a![1]! + b![1]! + c![1]!) / 3, (a![2]! + b![2]! + c![2]!) / 3];
      // The centre line at this z is at x=0, and y is the mid-height of the section.
      const axis = [0, (sampleCurve(shape.bottom, centroid[2]!) + sampleCurve(shape.top, centroid[2]!)) / 2, centroid[2]!];
      const outward = (centroid[0]! - axis[0]!) * normal[0]! + (centroid[1]! - axis[1]!) * normal[1]! + (centroid[2]! - axis[2]!) * normal[2]!;
      expect(outward).toBeGreaterThan(-1e-12);
    }
  });

  it('winds the nose cap forward and the tail cap rearward', () => {
    const mesh = buildLoft(spec());
    // Cap triangles are interleaved per segment: front, then rear.
    const capStart = mesh.sideTriangleCount;
    for (let j = 0; j < 16; j += 1) {
      const front = triangle(mesh.positions, mesh.indices, capStart + 2 * j);
      const rear = triangle(mesh.positions, mesh.indices, capStart + 2 * j + 1);
      expect(faceNormal(front[0]!, front[1]!, front[2]!)[2]!).toBeGreaterThan(-1e-12);
      expect(faceNormal(rear[0]!, rear[1]!, rear[2]!)[2]!).toBeLessThan(1e-12);
    }
  });

  it('rejects a loft with too few stations or ring points', () => {
    expect(() => buildLoft(spec({ stations: 1 }))).toThrow();
    expect(() => buildLoft(spec({ ringSegments: 2 }))).toThrow();
  });
});
