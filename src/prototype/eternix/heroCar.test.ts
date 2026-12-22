import { describe, expect, it } from 'vitest';
import { ETERNIX_PROTOTYPE_CONFIG } from '../../config/eternixPrototypeConfig';
import { buildHeroCarSpec, type ShellShape } from './heroCar';
import { buildLoft } from './heroLoft';

const dims = ETERNIX_PROTOTYPE_CONFIG.heroCar;
const spec = buildHeroCarSpec(dims);

/** The bounding box of a shell, built the same way the renderer builds it. */
function bounds(shell: ShellShape): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } {
  const mesh = buildLoft({ ...shell, stations: spec.stations, ringSegments: spec.ringSegments, exponent: spec.superellipseExponent });
  const pick = (axis: 0 | 1 | 2): number[] => mesh.positions.filter((_, index) => index % 3 === axis);
  const xs = pick(0);
  const ys = pick(1);
  const zs = pick(2);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
  };
}

describe('hero car shells', () => {
  it('is a plausible hatchback in metres', () => {
    const body = bounds(spec.body);
    const length = body.maxZ - body.minZ;
    const width = body.maxX - body.minX;
    const height = bounds(spec.roof).maxY;
    expect(length).toBeGreaterThan(3.9);
    expect(length).toBeLessThan(4.6);
    expect(width).toBeGreaterThan(1.6);
    expect(width).toBeLessThan(1.95);
    expect(height).toBeGreaterThan(1.2);
    expect(height).toBeLessThan(1.5);
  });

  it('is centred along its length and across its width', () => {
    const body = bounds(spec.body);
    expect((body.maxZ + body.minZ) / 2).toBeCloseTo(0, 1);
    expect((body.maxX + body.minX) / 2).toBeCloseTo(0, 6);
    expect(spec.cabinWidth).toBeLessThan(spec.bodyWidth);
  });

  it('keeps the glass over the body, inside its length, with the roof above the glass', () => {
    const body = bounds(spec.body);
    const glass = bounds(spec.glass);
    const roof = bounds(spec.roof);
    expect(glass.minZ).toBeGreaterThan(body.minZ);
    expect(glass.maxZ).toBeLessThan(body.maxZ);
    expect(glass.maxY).toBeGreaterThan(bounds(spec.body).maxY);
    expect(roof.maxY).toBeGreaterThan(glass.maxY);
    expect(roof.maxX).toBeLessThanOrEqual(glass.maxX + 1e-6);
  });

  it('keeps the glass narrower than the body', () => {
    expect(bounds(spec.glass).maxX).toBeLessThan(bounds(spec.body).maxX);
  });

  it('puts four wheels on the ground at the wheelbase and track', () => {
    expect(spec.wheels).toHaveLength(4);
    for (const wheel of spec.wheels) {
      expect(wheel.y).toBeCloseTo(dims.wheelRadiusMeters, 6);
      expect(Math.abs(wheel.z)).toBeCloseTo(dims.wheelbaseMeters / 2, 6);
      expect(Math.abs(wheel.x)).toBeCloseTo(dims.trackMeters / 2, 6);
    }
    expect(spec.wheels.filter((wheel) => wheel.z > 0)).toHaveLength(2);
    expect(spec.wheels.filter((wheel) => wheel.z < 0)).toHaveLength(2);
  });

  it('keeps the rim inside the tyre and the tyre inside the body length', () => {
    expect(dims.rimRadiusMeters).toBeLessThan(dims.wheelRadiusMeters);
    const body = bounds(spec.body);
    for (const wheel of spec.wheels) {
      expect(wheel.z - dims.wheelRadiusMeters).toBeGreaterThan(body.minZ);
      expect(wheel.z + dims.wheelRadiusMeters).toBeLessThan(body.maxZ);
    }
  });

  it('draws the arch just larger than the tyre', () => {
    expect(spec.archRadius).toBeGreaterThan(dims.wheelRadiusMeters);
    expect(spec.archRadius - dims.wheelRadiusMeters).toBeLessThan(0.12);
  });

  it('puts headlights at the nose and the tail lamp at the rear', () => {
    const body = bounds(spec.body);
    const heads = spec.lights.filter((light) => light.kind === 'head');
    const tails = spec.lights.filter((light) => light.kind === 'tail');
    expect(heads).toHaveLength(2);
    expect(tails).toHaveLength(1);
    for (const head of heads) expect(head.z).toBeGreaterThan(body.maxZ - 0.15);
    for (const tail of tails) expect(tail.z).toBeLessThan(body.minZ + 0.1);
    expect(tails[0]!.width).toBeGreaterThan(0.6);
  });

  it('keeps the skirt under the body line and inside the body length', () => {
    const body = bounds(spec.body);
    expect(spec.skirt.zFrontMeters).toBeLessThan(body.maxZ);
    expect(spec.skirt.zRearMeters).toBeGreaterThan(body.minZ);
    expect(spec.skirt.y - spec.skirt.height / 2).toBeGreaterThanOrEqual(0);
  });

  it('is deterministic for the same dimensions', () => {
    expect(buildHeroCarSpec(dims)).toEqual(spec);
  });
});
