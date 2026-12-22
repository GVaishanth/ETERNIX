import { describe, expect, it } from 'vitest';
import { buildCityScenery, buildCityPatchScenery } from './cityScenery';
import { patchCarSpots, patchRect, patchSegments } from './cityPatch';
import { buildLoopCityNetwork } from './cityNetwork';
import { FLAT_GROUND } from '../hillsideGround';
import { pixelRatioFor4K } from '../../config/quality4kConfig';

const rect = patchRect();
const inside = (x: number, z: number) => x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1;
const centreOf = (f: { x0: number; x1: number; z0: number; z1: number }) => [(f.x0 + f.x1) / 2, (f.z0 + f.z1) / 2] as const;

describe('the 4x4 patch', () => {
  it('is the original core: 800 m square, centred on the origin', () => {
    expect(rect).toEqual({ x0: -400, x1: 400, z0: -400, z1: 400 });
  });

  it('has the same buildings, trees, lamps, and signs as the whole city inside its square', () => {
    const whole = buildCityScenery(undefined, FLAT_GROUND);
    const patch = buildCityPatchScenery(0, 3, FLAT_GROUND);

    const wholeBuildings = whole.buildings.filter((b) => inside(...centreOf(b.footprint))).map((b) => b.id).sort();
    expect(patch.buildings.map((b) => b.id).sort()).toEqual(wholeBuildings);
    expect(wholeBuildings.length).toBeGreaterThan(50);

    const wholeTrees = whole.trees.filter((t) => inside(t.x, t.z)).map((t) => t.id).sort();
    expect(patch.trees.map((t) => t.id).sort()).toEqual(wholeTrees);

    const wholeLamps = whole.lamps.filter((l) => inside(l.x, l.z)).map((l) => l.id).sort();
    expect(patch.lamps.map((l) => l.id).sort()).toEqual(wholeLamps);
    expect(wholeLamps.length).toBeGreaterThan(50);

    const wholeSigns = whole.signs.filter((s) => inside(s.x, s.z)).map((s) => s.id).sort();
    expect(patch.signs.map((s) => s.id).sort()).toEqual(wholeSigns);
  });

  it('keeps the cells of the patch only', () => {
    const patch = buildCityPatchScenery(0, 3, FLAT_GROUND);
    expect(patch.cells).toHaveLength(16);
    for (const cell of patch.cells) {
      expect(cell.i).toBeGreaterThanOrEqual(0);
      expect(cell.i).toBeLessThanOrEqual(3);
      expect(cell.j).toBeGreaterThanOrEqual(0);
      expect(cell.j).toBeLessThanOrEqual(3);
    }
  });

  it('takes its roads from the loop network: streets in both directions, every middle inside the square', () => {
    const network = buildLoopCityNetwork();
    const segments = patchSegments(network);
    expect(segments.length).toBeGreaterThan(20);
    const streets = segments.filter((s) => s.kind !== 'junction');
    const junctions = segments.filter((s) => s.kind === 'junction');
    expect(streets.length).toBeGreaterThan(0);
    expect(junctions.length).toBeGreaterThan(0);
    for (const s of segments) {
      const mid = s.junction ? s.junction.centre : s.centerline!.points[Math.floor(s.centerline!.points.length / 2)]!;
      expect(inside(mid.x, mid.z)).toBe(true);
    }
  });

  it('places cars in the square, on straight streets, facing finite directions', () => {
    const network = buildLoopCityNetwork();
    const spots = patchCarSpots(network);
    expect(spots.length).toBeGreaterThan(15);
    const segmentKinds = new Map(network.segments.map((s) => [s.id, s.kind]));
    // An outer street's cars sit half a lane (1.8 m) outside the square, so the square is widened by 2 m here.
    const near = (x: number, z: number) => x >= rect.x0 - 2 && x <= rect.x1 + 2 && z >= rect.z0 - 2 && z <= rect.z1 + 2;
    for (const spot of spots) {
      expect(near(spot.x, spot.z)).toBe(true);
      expect(Number.isFinite(spot.yawRadians)).toBe(true);
      expect(segmentKinds.get(spot.segmentId)).not.toBe('junction');
    }
    // Both lanes are used.
    const yaws = new Set(spots.map((s) => Math.round(((s.yawRadians % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * 100)));
    expect(yaws.size).toBeGreaterThan(1);
  });
});

describe('the 4K pixel ratio', () => {
  it('reaches the 4K size on a common window', () => {
    expect(pixelRatioFor4K(1920, 1080)).toBe(2);
    expect(pixelRatioFor4K(1280, 720)).toBe(3);
    expect(pixelRatioFor4K(3840, 2160)).toBe(1);
  });

  it('takes the larger ratio, clamps to the bounds, and gives 1 for no window', () => {
    expect(pixelRatioFor4K(5000, 2000)).toBeCloseTo(1.08, 5);
    expect(pixelRatioFor4K(800, 400)).toBe(4);
    expect(pixelRatioFor4K(0, 0)).toBe(1);
    expect(pixelRatioFor4K(Number.NaN, 1080)).toBe(1);
  });
});
