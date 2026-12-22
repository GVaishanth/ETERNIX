import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../traffic/laneGraph';
import { buildLoopCityNetwork } from './city/cityNetwork';
import { buildRoadElevation, OVERPASS_TIE_METERS, type RoadElevation } from './roadElevation';
import type { LaneGraph, LanePath } from '../traffic/laneGraph';

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

/** A hand-built lane through the given points. Only the fields the elevation lookup reads are filled in. */
function laneThrough(id: string, points: { x: number; y: number; z: number }[], periodMeters?: number): LanePath {
  const s = [0];
  const headings: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) throw new Error('bad fixture');
    s.push((s[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.z - a.z));
  }
  points.forEach((_, i) => {
    const here = points[i];
    const next = points[Math.min(i + 1, points.length - 1)];
    const prev = points[Math.max(i - 1, 0)];
    const dx = (next?.x ?? 0) - (prev?.x ?? 0);
    const dz = (next?.z ?? 0) - (prev?.z ?? 0);
    headings.push(here ? Math.atan2(dx, dz) : 0);
  });
  return {
    id,
    kind: 'segment',
    ownerId: id,
    direction: 'F',
    laneIndex: 0,
    offsetMeters: 0,
    points,
    headings,
    s,
    lengthMeters: s[s.length - 1] ?? 0,
    speedLimitMps: 10,
    entryKey: '',
    exitKey: '',
    successorIds: [],
    lateralIds: [],
    periodMeters,
  } as LanePath;
}

function graphOf(...lanes: LanePath[]): LaneGraph {
  return { lanes, byId: new Map(lanes.map((lane) => [lane.id, lane])) };
}

/** A straight eastward road from x=0 to x=400, climbing at 5 percent. Samples every 10 m. */
function climbingEast(): LanePath {
  const points = [];
  for (let x = 0; x <= 400; x += 10) points.push({ x, y: 0.05 * x, z: 0 });
  return laneThrough('east', points);
}

describe('road elevation lookup', () => {
  it('reports a climb: the height follows the road and the grade is the slope, positive for a car going uphill', () => {
    const elevation = buildRoadElevation(graphOf(climbingEast()));
    const at = elevation.surfaceAt(103, 0, EAST)!;
    expect(at.heightMeters).toBeCloseTo(5.15, 6);
    expect(at.grade).toBeCloseTo(0.05, 6);
  });

  it('a car facing the other way on the same road sees the grade with the opposite sign', () => {
    const elevation = buildRoadElevation(graphOf(climbingEast()));
    const back = elevation.surfaceAt(103, 0, WEST)!;
    expect(back.heightMeters).toBeCloseTo(5.15, 6);
    expect(back.grade).toBeCloseTo(-0.05, 6);
  });

  it('a lane that runs downhill in its travel direction gives a negative grade to a car travelling with it', () => {
    const points = [];
    for (let x = 400; x >= 0; x -= 10) points.push({ x, y: 0.05 * x, z: 0 });
    const elevation = buildRoadElevation(graphOf(laneThrough('west', points)));
    const down = elevation.surfaceAt(103, 0, WEST)!;
    expect(down.grade).toBeCloseTo(-0.05, 6);
  });

  it('is zero off the road, and zero everywhere on a flat graph', () => {
    const elevation = buildRoadElevation(graphOf(climbingEast()));
    expect(elevation.surfaceAt(1000, 1000, EAST)).toBeNull();

    const flat = buildRoadElevation(graphOf(laneThrough('flat', [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }])));
    expect(flat.isFlat).toBe(true);
    expect(flat.surfaceAt(50, 0, EAST)).toBeNull();
  });

  it('on the real city loop graph, the hillside crest rises to 12 m and the flat city reads zero', () => {
    const elevation = buildRoadElevation(buildLaneGraph(buildLoopCityNetwork()));
    expect(elevation.isFlat).toBe(false);
    // Node (9, 2) is the crest at x = 1400, z = 0. A car just north of it, on V-9-2, is within a few centimetres of 12 m.
    const crest = elevation.surfaceAt(1400, 10.2, 0);
    expect(crest?.heightMeters).toBeGreaterThan(11.5);
    expect(crest?.heightMeters).toBeLessThanOrEqual(12);
    // Node (-1, -1) is a flat junction in the city: the surface is at zero.
    const flat = elevation.surfaceAt(-600, -600, 0);
    expect(flat).not.toBeNull();
    expect(flat?.heightMeters).toBeCloseTo(0, 6);
    expect(flat?.grade).toBeCloseTo(0, 6);
  });

  it('finds the road across the wrap seam of a looping graph', () => {
    const period = 2400;
    // A road that starts just before the seam (x = 2300) and runs past it (x = 2500), rising 5 percent.
    const points = [];
    for (let x = 2300; x <= 2500; x += 10) points.push({ x, y: 0.05 * (x - 2300), z: 0 });
    const elevation = buildRoadElevation(graphOf(laneThrough('seam', points, period)));
    // x = 50 is the same place as x = 2450 on the loop. The surface there is 0.05 * 150 = 7.5 m high.
    const beyond = elevation.surfaceAt(50, 0, EAST)!;
    expect(beyond.heightMeters).toBeCloseTo(7.5, 6);
    expect(beyond.grade).toBeCloseTo(0.05, 6);
    expect(elevation.surfaceAt(2450, 0, EAST)?.heightMeters).toBeCloseTo(7.5, 6);
  });

  it('returns each sample\'s own height when the query sits on the sample', () => {
    const elevation = buildRoadElevation(graphOf(climbingEast()));
    for (let x = 0; x <= 400; x += 40) {
      expect(elevation.surfaceAt(x, 0, EAST)?.heightMeters).toBeCloseTo(0.05 * x, 6);
    }
  });
});

/*
 * Overpasses: two roads at different heights. The lookup takes the car's height as a hint. A hint can only pick between
 * aligned lanes within OVERPASS_TIE_METERS of the nearest one, so it cannot pull a car onto a road further away.
 */
describe('road elevation: a height hint separates overpasses', () => {
  /** A ground road along z = 0 and an overpass deck to its north, both eastbound, the deck 5 m up. */
  function overpassPair(deckZ: number): RoadElevation {
    const ground = laneThrough('ground', [0, 50, 100, 150, 200, 250, 300, 350, 400].map((x) => ({ x, y: 0, z: 0 })));
    const deck = laneThrough('deck', [0, 50, 100, 150, 200, 250, 300, 350, 400].map((x) => ({ x, y: 5, z: deckZ })));
    return buildRoadElevation(graphOf(ground, deck));
  }

  it('without a hint, the nearest aligned lane is taken, as before', () => {
    const elevation = overpassPair(3.5);
    expect(elevation.surfaceAt(200, 1.5, EAST)?.heightMeters).toBeCloseTo(0, 9);
  });

  it('with the car on the deck, the deck is read even though the ground road is nearer in plan', () => {
    const elevation = overpassPair(3.5);
    expect(elevation.surfaceAt(200, 1.5, EAST, 5)?.heightMeters).toBeCloseTo(5, 9);
  });

  it('with the car on the ground, the ground is read even when the deck is the nearer lane', () => {
    const elevation = overpassPair(3.5);
    expect(elevation.surfaceAt(200, 2.5, EAST, 0)?.heightMeters).toBeCloseTo(0, 9);
  });

  it('a deck further away than the tie window is never chosen, so a hint cannot pull a car onto it', () => {
    const elevation = overpassPair(3 * OVERPASS_TIE_METERS + 4);
    expect(elevation.surfaceAt(200, 0.5, EAST, 5)?.heightMeters).toBeCloseTo(0, 9);
  });

  it('a perpendicular road at a different height is still ignored, hint or not', () => {
    const ground = laneThrough('ground', [0, 50, 100, 150, 200, 250, 300, 350, 400].map((x) => ({ x, y: 0, z: 0 })));
    const cross = laneThrough('cross', [0, 50, 100, 150, 200].map((z) => ({ x: 200, y: 5, z: z - 100 })));
    const elevation = buildRoadElevation(graphOf(ground, cross));
    expect(elevation.surfaceAt(200, 0, EAST, 5)?.heightMeters).toBeCloseTo(0, 9);
  });
});

describe('road elevation: a car rotated off every lane keeps its height', () => {
  it('at the west edge of the cross street over the tunnel, a car turned to -61 degrees keeps the road height, not the tunnel floor', () => {
    const elevation = buildRoadElevation(buildLaneGraph(buildLoopCityNetwork()));
    // (1393.5, 778.2) is on V-9-5 at about 23.8 m. The tunnel road, at floor level, is 22 m away and is the only aligned lane
    // at this heading. A lane that far, at another height, is not the car's road, so there is no surface: standOnRoad then
    // leaves the car at its height. The old lookup returned the floor (0 m) here.
    const turned = (-61 * Math.PI) / 180;
    const surface = elevation.surfaceAt(1393.5, 778.2, turned, 23.8);
    expect(surface?.heightMeters ?? 23.8).toBeGreaterThan(20);
    // Rotated to 74 degrees, where a connector and the tunnel road are aligned within 12 m: still not the floor.
    const rotated = (74.2 * Math.PI) / 180;
    expect(elevation.surfaceAt(1406.39, 782.6, rotated, 23.9)?.heightMeters ?? 23.9).toBeGreaterThan(20);
  });

  it('a car well off every lane sees no road at its height, and keeps the old nearest-lane answer with no hint', () => {
    // The last sample is 0.5 m up so the graph is not flat (a flat graph has no surface anywhere).
    const ground = laneThrough('ground', [0, 50, 100, 150, 200].map((x, i) => ({ x, y: i === 4 ? 0.5 : 0, z: 0 })));
    const elevation = buildRoadElevation(graphOf(ground));
    // Misaligned (heading north, lane runs east), 20 m off the lane, hint 9 m up: beyond road reach and at another height.
    expect(elevation.surfaceAt(100, 20, 0, 9)).toBeNull();
    // The same car with no hint keeps the old nearest-lane answer.
    const noHint = elevation.surfaceAt(100, 20, 0);
    expect(noHint).not.toBeNull();
    expect(noHint?.heightMeters ?? NaN).toBeLessThan(1);
  });
});

describe('road elevation: a hint never changes a single road', () => {
  it('on one climbing road, every query gives the same surface with or without a hint', () => {
    const elevation = buildRoadElevation(graphOf(climbingEast()));
    for (let x = 5; x < 400; x += 5) {
      for (const z of [-3, 1.5, 3]) {
        const plain = elevation.surfaceAt(x, z, EAST);
        for (const hint of [0, 3.3, 9.9, 15]) {
          const hinted = elevation.surfaceAt(x, z, EAST, hint);
          expect(hinted?.heightMeters ?? null, `x=${x} z=${z} hint=${hint}`).toBeCloseTo(plain?.heightMeters ?? 0, 9);
          expect(hinted?.grade ?? null, `grade x=${x} z=${z} hint=${hint}`).toBeCloseTo(plain?.grade ?? 0, 9);
        }
      }
    }
  });
});
