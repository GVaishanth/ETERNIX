/*
 * Smooth procedural bodies for the hero car. A body is a stack of rounded cross-sections along the car's length (z).
 * Each section is a superellipse, so the shoulders curve smoothly instead of forming hard corners. The sections come
 * from three smooth curves (bottom, top, and half-width), and the stations are bunched near the nose and tail so the
 * ends close neatly. This module is pure: no three.js, so the geometry can be tested directly. All units are metres.
 */

/** A smooth curve through control points, sorted by z. Values between points are interpolated, never overshoot much. */
export interface Curve {
  readonly z: readonly number[];
  readonly v: readonly number[];
}

export interface LoftSpec {
  readonly zRear: number;
  readonly zFront: number;
  readonly bottom: Curve;
  readonly top: Curve;
  readonly halfWidth: Curve;
  /** Number of cross-sections along the length. More gives smoother ends. */
  readonly stations: number;
  /** Number of points around each cross-section. */
  readonly ringSegments: number;
  /** Superellipse exponent. 2 is an ellipse, and larger values give flatter sides and tighter shoulders. */
  readonly exponent: number;
}

export interface LoftMesh {
  /** Flat xyz triples. */
  readonly positions: readonly number[];
  /** Triangle indices into positions. The first sideTriangleCount*3 indices form the side. The rest are end caps. */
  readonly indices: readonly number[];
  readonly sideTriangleCount: number;
}

/** Samples a curve at z with a monotone-leaning cubic Hermite. Clamped to the ends. */
export function sampleCurve(curve: Curve, z: number): number {
  const count = curve.z.length;
  if (count === 0) throw new Error('sampleCurve: empty curve');
  if (count === 1) return curve.v[0] ?? 0;
  const first = curve.z[0] ?? 0;
  const last = curve.z[count - 1] ?? 0;
  if (z <= first) return curve.v[0] ?? 0;
  if (z >= last) return curve.v[count - 1] ?? 0;

  let k = 0;
  while (k < count - 2 && (curve.z[k + 1] ?? 0) < z) k += 1;
  const z0 = curve.z[k] ?? 0;
  const z1 = curve.z[k + 1] ?? 0;
  const v0 = curve.v[k] ?? 0;
  const v1 = curve.v[k + 1] ?? 0;
  const h = z1 - z0;
  const m0 = tangent(curve, k);
  const m1 = tangent(curve, k + 1);
  const t = (z - z0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * h * m1;
}

/** The slope at control point k, from its neighbours. One-sided at the ends. */
function tangent(curve: Curve, k: number): number {
  const count = curve.z.length;
  const left = Math.max(0, k - 1);
  const right = Math.min(count - 1, k + 1);
  const dz = (curve.z[right] ?? 0) - (curve.z[left] ?? 0);
  if (dz === 0) return 0;
  return ((curve.v[right] ?? 0) - (curve.v[left] ?? 0)) / dz;
}

/** A signed power, so the cross-section stays symmetric around zero. */
function signedPow(value: number, power: number): number {
  return Math.sign(value) * Math.pow(Math.abs(value), power);
}

/** Minimum half-width and height so the rings never collapse to a line. */
const MIN_HALF = 0.03;

export function buildLoft(spec: LoftSpec): LoftMesh {
  if (spec.stations < 2 || spec.ringSegments < 3) throw new Error('buildLoft: needs at least 2 stations and 3 ring segments');
  const positions: number[] = [];
  const indices: number[] = [];
  const ring = spec.ringSegments;
  const stations = spec.stations;
  const span = spec.zFront - spec.zRear;

  // Stations are spaced by a cosine, so they bunch near both ends.
  for (let i = 0; i < stations; i += 1) {
    const s = (1 - Math.cos((Math.PI * i) / (stations - 1))) / 2;
    const z = spec.zRear + span * s;
    const bottom = sampleCurve(spec.bottom, z);
    const top = sampleCurve(spec.top, z);
    const halfW = Math.max(MIN_HALF, sampleCurve(spec.halfWidth, z));
    const mid = (bottom + top) / 2;
    const halfH = Math.max(MIN_HALF, (top - bottom) / 2);
    const power = 2 / spec.exponent;
    for (let j = 0; j < ring; j += 1) {
      const theta = (Math.PI * 2 * j) / ring;
      const x = halfW * signedPow(Math.cos(theta), power);
      const y = mid + halfH * signedPow(Math.sin(theta), power);
      positions.push(x, y, z);
    }
  }

  // Side quads. Winding is set so the normals point outward (checked in the tests).
  for (let i = 0; i < stations - 1; i += 1) {
    for (let j = 0; j < ring; j += 1) {
      const a = i * ring + j;
      const b = i * ring + ((j + 1) % ring);
      const c = (i + 1) * ring + j;
      const d = (i + 1) * ring + ((j + 1) % ring);
      indices.push(a, b, c, b, d, c);
    }
  }
  const sideTriangleCount = indices.length / 3;

  // End caps. Each end gets a centre vertex and a fan, wound to face outward.
  const rearCentre = addCentre(positions, spec, spec.zRear);
  const frontCentre = addCentre(positions, spec, spec.zFront);
  const lastRing = (stations - 1) * ring;
  for (let j = 0; j < ring; j += 1) {
    const next = (j + 1) % ring;
    // Front cap faces +z: (j, next, centre). Rear cap faces -z: the same fan with the order reversed.
    indices.push(lastRing + j, lastRing + next, frontCentre);
    indices.push(next, j, rearCentre);
  }
  return { positions, indices, sideTriangleCount };
}

/** Adds the centre of an end cap, at the mid-height of that section. */
function addCentre(positions: number[], spec: LoftSpec, z: number): number {
  const index = positions.length / 3;
  const bottom = sampleCurve(spec.bottom, z);
  const top = sampleCurve(spec.top, z);
  positions.push(0, (bottom + top) / 2, z);
  return index;
}
