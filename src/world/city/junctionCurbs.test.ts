import { describe, expect, it } from 'vitest';
import { getWorldDefinition } from '../worlds';
import type { RoadNetwork, RoadSegment } from '../roadTypes';
import { CURB_HEIGHT_METERS, CURB_RADIUS_METERS, CURB_WIDTH_METERS, filletRadiusFor, junctionCurbsWhole, kerbLayoutOf } from './junctionCurbs';
import { RAMP_BULGE_METERS } from './cityLayout';

/*
 * Curbs at the city's streets and intersections: the fillet rule, the corner joins, and the straight runs. The curb must
 * be one continuous line: each fillet meets its arms' stubs, each stub ends on the footprint edge, and every street has
 * curb along both edges for its whole length, outside the lanes.
 */

describe('fillet radius', () => {
  it('uses the full radius where the footprint has room, and shrinks it where it does not', () => {
    expect(filletRadiusFor(6.5, 6.5, 10.2)).toBe(CURB_RADIUS_METERS);
    expect(filletRadiusFor(9.5, 9.5, 10.2)).toBeNull();
    const shrunk = filletRadiusFor(7.8, 7.8, 10.2);
    expect(shrunk).not.toBeNull();
    expect(shrunk!).toBeLessThan(CURB_RADIUS_METERS);
  });
});

const HALF = 10.2;

function junctionWith(ports: readonly string[]): RoadSegment {
  const centre = { x: 100, y: 0, z: 200 };
  const all: Record<string, { position: { x: number; y: number; z: number }; outward: { x: number; y: number; z: number } }> = {
    north: { position: { x: 100, y: 0, z: 200 + HALF }, outward: { x: 0, y: 0, z: 1 } },
    east: { position: { x: 100 + HALF, y: 0, z: 200 }, outward: { x: 1, y: 0, z: 0 } },
    south: { position: { x: 100, y: 0, z: 200 - HALF }, outward: { x: 0, y: 0, z: -1 } },
    west: { position: { x: 100 - HALF, y: 0, z: 200 }, outward: { x: -1, y: 0, z: 0 } },
  };
  return {
    id: 'test-junction',
    kind: 'junction',
    roadType: 'junction',
    ports: ports.map((id) => ({ id, ...all[id]!, widthMeters: 14, elevationMeters: 0, terminal: false })),
    centerline: null,
    lengthMeters: 20.4,
    curvatureRadiusMeters: null,
    arc: null,
    junction: { centre, halfSizeMeters: HALF },
  } as unknown as RoadSegment;
}

describe('a junction in isolation', () => {
  it('a three-way junction gets one fillet per corner where a vertical arm meets a horizontal one, each with two stubs', () => {
    const network = { segments: [junctionWith(['north', 'east', 'west'])] } as unknown as RoadNetwork;
    const layout = kerbLayoutOf(network);
    expect(layout.fillets).toHaveLength(2);
    expect(layout.runs.filter((run) => run.kind === 'stub')).toHaveLength(4);
    expect(junctionCurbsWhole(network)).not.toBeNull();
  });

  it('a stub runs from its fillet end to the footprint edge, on the arm side', () => {
    const network = { segments: [junctionWith(['north', 'east'])] } as unknown as RoadNetwork;
    const layout = kerbLayoutOf(network);
    expect(layout.fillets).toHaveLength(1);
    const fillet = layout.fillets[0]!;
    const stubs = layout.runs.filter((run) => run.kind === 'stub');
    const vertical = stubs.find((run) => run.nx !== 0)!;
    const horizontal = stubs.find((run) => run.nz !== 0)!;
    // The vertical stub starts where the fillet meets the north arm, and ends on the footprint's north edge.
    expect(vertical.a.x).toBeCloseTo(fillet.vEnd.x, 9);
    expect(vertical.a.z).toBeCloseTo(fillet.vEnd.z, 9);
    expect(vertical.b.z).toBeCloseTo(200 + HALF, 9);
    // The horizontal stub starts where the fillet meets the east arm, and ends on the footprint's east edge.
    expect(horizontal.a.x).toBeCloseTo(fillet.hEnd.x, 9);
    expect(horizontal.a.z).toBeCloseTo(fillet.hEnd.z, 9);
    expect(horizontal.b.x).toBeCloseTo(100 + HALF, 9);
  });

  it('a junction with no two adjacent arms gets no kerb', () => {
    const network = { segments: [junctionWith(['north', 'south'])] } as unknown as RoadNetwork;
    expect(kerbLayoutOf(network).fillets).toHaveLength(0);
    expect(kerbLayoutOf(network).runs).toHaveLength(0);
    expect(junctionCurbsWhole(network)).toBeNull();
  });
});

describe('the city network', () => {
  const network = getWorldDefinition('city').network as RoadNetwork;
  const layout = kerbLayoutOf(network);
  const byId = new Map(network.segments.map((segment) => [segment.id, segment]));

  it('every fillet has exactly one stub on each of its two arms, joined at its ends', () => {
    expect(layout.fillets.length).toBeGreaterThan(0);
    for (const fillet of layout.fillets) {
      const stubs = layout.runs.filter((run) => run.kind === 'stub' && run.segmentId === fillet.junctionId);
      const atVertical = stubs.filter((run) => Math.abs(run.a.x - fillet.vEnd.x) < 1e-9 && Math.abs(run.a.z - fillet.vEnd.z) < 1e-9);
      const atHorizontal = stubs.filter((run) => Math.abs(run.a.x - fillet.hEnd.x) < 1e-9 && Math.abs(run.a.z - fillet.hEnd.z) < 1e-9);
      expect(atVertical).toHaveLength(1);
      expect(atHorizontal).toHaveLength(1);
    }
  });

  it('every stub ends on its junction footprint edge', () => {
    for (const run of layout.runs.filter((item) => item.kind === 'stub')) {
      const junction = byId.get(run.segmentId)!.junction!;
      const onEdge =
        Math.abs(Math.abs(run.b.x - junction.centre.x) - junction.halfSizeMeters) < 1e-6 ||
        Math.abs(Math.abs(run.b.z - junction.centre.z) - junction.halfSizeMeters) < 1e-6;
      expect(onEdge).toBe(true);
    }
  });

  it('every city street has curb along both edges for its whole length', () => {
    const streets = network.segments.filter((segment) => segment.kind === 'straight' && segment.roadType === 'city' && !segment.underground);
    expect(streets.length).toBeGreaterThan(0);
    for (const street of streets) {
      const start = street.ports.find((port) => port.id === 'start')!;
      const end = street.ports.find((port) => port.id === 'end')!;
      const length = Math.hypot(end.position.x - start.position.x, end.position.z - start.position.z);
      const runs = layout.runs.filter((run) => run.kind === 'street' && run.segmentId === street.id);
      const total = runs.reduce((sum, run) => sum + Math.hypot(run.b.x - run.a.x, run.b.z - run.a.z), 0);
      expect(total).toBeCloseTo(2 * length, 4);
    }
  });

  it('street curb sits on the road edge, outside the lanes, and points away from the road', () => {
    const runs = layout.runs.filter((run) => run.kind === 'street');
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs.slice(0, 2000)) {
      const street = byId.get(run.segmentId)!;
      const start = street.ports.find((port) => port.id === 'start')!;
      const end = street.ports.find((port) => port.id === 'end')!;
      const dx = end.position.x - start.position.x;
      const dz = end.position.z - start.position.z;
      const length = Math.hypot(dx, dz);
      const half = street.roadWidthMeters / 2;
      for (const point of [run.a, run.b]) {
        const offset = ((point.x - start.position.x) * -dz + (point.z - start.position.z) * dx) / length;
        expect(Math.abs(Math.abs(offset) - half)).toBeLessThan(1e-6);
        // The band lies on the side it points to.
        expect(Math.sign(offset)).toBe(Math.sign(run.nx * -dz + run.nz * dx));
      }
    }
  });

  it('the network builds a non-empty curb mesh', () => {
    const buffers = junctionCurbsWhole(network);
    expect(buffers).not.toBeNull();
    expect(buffers!.walls!.triangleCount).toBeGreaterThan(0);
    expect(buffers!.border!.triangleCount).toBeGreaterThan(0);
  });
});

/*
 * The street kerb follows the road profile. A street's centreline can rise above the straight line between its ports (the
 * north deck ramp, V-7-5, bulges RAMP_BULGE_METERS at mid-span). The kerb must sit on that centreline, not on the chord.
 * Expected heights are computed here by linear interpolation of the centreline's own samples, independent of the code under
 * test. Pre-change inventory (Stage 28R): 124788 runs, and the whole-network walls/border/walk vertex counts below.
 */
describe('the street kerb follows the road profile', () => {
  const network = getWorldDefinition('city').network as RoadNetwork;
  const layout = kerbLayoutOf(network);
  const byId = new Map(network.segments.map((segment) => [segment.id, segment]));
  const streetRunsOf = new Map<string, typeof layout.runs>();
  for (const run of layout.runs) {
    if (run.kind !== 'street') continue;
    const list = streetRunsOf.get(run.segmentId) ?? [];
    list.push(run);
    streetRunsOf.set(run.segmentId, list);
  }
  const v75 = byId.get('V-7-5')!;
  const v75Start = v75.ports.find((port) => port.id === 'start')!;
  const v75End = v75.ports.find((port) => port.id === 'end')!;

  /** Distance along a straight street from its start port, of a point projected on the street's direction. */
  function distanceAlong(segment: RoadSegment, x: number, z: number): number {
    const start = segment.ports.find((port) => port.id === 'start')!;
    const end = segment.ports.find((port) => port.id === 'end')!;
    const dx = end.position.x - start.position.x;
    const dz = end.position.z - start.position.z;
    const length = Math.hypot(dx, dz);
    return ((x - start.position.x) * dx + (z - start.position.z) * dz) / length;
  }

  /** Height of the segment's centreline at distance s, interpolated between its own samples. */
  function centreY(segment: RoadSegment, s: number): number {
    const line = segment.centerline!;
    const last = line.s.length - 1;
    if (s <= line.s[0]!) return line.points[0]!.y;
    if (s >= line.s[last]!) return line.points[last]!.y;
    let k = 0;
    while (line.s[k + 1]! < s) k += 1;
    const t = (s - line.s[k]!) / (line.s[k + 1]! - line.s[k]!);
    return line.points[k]!.y + (line.points[k + 1]!.y - line.points[k]!.y) * t;
  }

  /** Height of the straight line between the two ports at distance s. */
  function chordY(segment: RoadSegment, s: number): number {
    const start = segment.ports.find((port) => port.id === 'start')!;
    const end = segment.ports.find((port) => port.id === 'end')!;
    const length = Math.hypot(end.position.x - start.position.x, end.position.z - start.position.z);
    return start.position.y + ((end.position.y - start.position.y) * s) / length;
  }

  it('V-7-5 kerb follows its centreline at every station, not the straight line between its ports', () => {
    for (const z of [620, 640, 660, 680, 700, 720, 740, 760, 780]) {
      const points = streetRunsOf.get('V-7-5')!.flatMap((run) => [run.a, run.b]).filter((p) => Math.abs(p.z - z) < 2.5);
      expect(points.length, `kerb end near z ${z}`).toBeGreaterThan(0);
      for (const p of points) expect(Math.abs(p.y - centreY(v75, distanceAlong(v75, p.x, p.z)))).toBeLessThan(1e-5);
    }
    // At mid-span the kerb stands the ramp's bulge above the chord, the same as the road.
    const mid = streetRunsOf.get('V-7-5')!.flatMap((run) => [run.a, run.b]).reduce((best, p) =>
      Math.abs(p.z - 700) < Math.abs(best.z - 700) ? p : best);
    const s = distanceAlong(v75, mid.x, mid.z);
    expect(mid.y - chordY(v75, s)).toBeCloseTo(RAMP_BULGE_METERS * Math.sin((Math.PI * s) / v75.lengthMeters), 3);
  });

  it('a street whose centreline is straight between its ports keeps the port-chord height', () => {
    const linear = network.segments.filter(
      (segment) => segment.kind === 'straight' && segment.roadType === 'city' && segment.centerline && !segment.underground && segment.id !== 'V-7-5',
    );
    expect(linear.length).toBeGreaterThan(1000);
    for (const segment of linear) {
      for (const run of streetRunsOf.get(segment.id) ?? []) {
        for (const p of [run.a, run.b]) {
          expect(Math.abs(p.y - chordY(segment, distanceAlong(segment, p.x, p.z)))).toBeLessThan(1e-9);
        }
      }
    }
  });

  it('the curb top stays CURB_HEIGHT_METERS above the road profile along the whole of V-7-5', () => {
    const top = junctionCurbsWhole(network)!.border!.positions;
    let checked = 0;
    for (let i = 0; i < top.length; i += 3) {
      const x = top[i]!, y = top[i + 1]!, z = top[i + 2]!;
      if (z <= 615 || z >= 785 || Math.abs(Math.abs(x - 1000) - 7.375) > 0.2) continue;
      checked += 1;
      expect(Math.abs(y - centreY(v75, z - v75Start.position.z) - CURB_HEIGHT_METERS)).toBeLessThan(1e-5);
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('the curb wall base stays 0.20 m below the road profile, and the top 0.14 m above it, on V-7-5', () => {
    const walls = junctionCurbsWhole(network)!.walls!.positions;
    const offsets = new Set<string>();
    let checked = 0;
    for (let i = 0; i < walls.length; i += 3) {
      const x = walls[i]!, y = walls[i + 1]!, z = walls[i + 2]!;
      if (z <= 615 || z >= 785 || Math.abs(Math.abs(x - 1000) - 7.375) > 0.2) continue;
      checked += 1;
      const d = y - centreY(v75, z - v75Start.position.z);
      expect(Math.min(Math.abs(d - CURB_HEIGHT_METERS), Math.abs(d + 0.2))).toBeLessThan(1e-5);
      offsets.add(d > 0 ? 'top' : 'base');
    }
    expect(checked).toBeGreaterThan(100);
    expect([...offsets].sort()).toEqual(['base', 'top']);
  });

  it('at both V-7-5 ends the kerb meets the junction stub at the same height, on both sides', () => {
    for (const z of [v75Start.position.z, v75End.position.z]) {
      for (const x of [1000 - 7.2, 1000 + 7.2]) {
        const street = streetRunsOf.get('V-7-5')!.flatMap((run) => [run.a, run.b]).find((p) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.z - z) < 1e-6);
        expect(street, `V-7-5 kerb at (${x}, ${z})`).toBeDefined();
        const stubs = layout.runs.filter((run) => run.kind === 'stub' && [run.a, run.b].some((p) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.z - z) < 1e-6));
        expect(stubs.length, `junction stub at (${x}, ${z})`).toBeGreaterThan(0);
        for (const run of stubs) {
          const q = [run.a, run.b].find((p) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.z - z) < 1e-6)!;
          expect(Math.abs(q.y - street!.y)).toBeLessThan(1e-9);
        }
      }
    }
  });

  it('horizontal geometry and topology are unchanged: offsets, width, run count, and mesh sizes', () => {
    // Values are the pre-change baseline recorded by the Stage 28R inventory (/tmp/st28r/before/summary.json).
    const runs = streetRunsOf.get('V-7-5')!;
    expect(runs).toHaveLength(72);
    for (const run of runs) {
      for (const p of [run.a, run.b]) expect(Math.abs(Math.abs(p.x - 1000) - 7.2)).toBeLessThan(1e-9);
    }
    const inBand = (z: number) => z > 615 && z < 785;
    const whole = junctionCurbsWhole(network)!;
    const border = whole.border!.positions;
    for (let i = 0; i < border.length; i += 3) {
      if (!inBand(border[i + 2]!) || Math.abs(border[i]! - 1000) > 8) continue;
      const off = Math.abs(border[i]! - 1000);
      expect(Math.min(Math.abs(off - 7.2), Math.abs(off - (7.2 + CURB_WIDTH_METERS)))).toBeLessThan(1e-4);
    }
    // Re-baselined when the farm layout gained a seeded choice of which blocks get a barn and field (farmLayout.ts).
    // The blocks left without a field are ordinary streets, so they now carry curb runs: 3388 more runs, and the wall,
    // border and walk vertices grow with them. The per-street checks above (the offsets, width and the port-chord heights)
    // are unchanged.
    expect(layout.runs).toHaveLength(128176);
    // Mesh sizes changed when the fillet and walk arcs went from 8 to 16 segments (ARC_STEPS, WALK_ARC_STEPS). The walls
    // grow by the fillets only: 998304 street vertices plus 209536 fillet vertices at 8 segments, doubled. The border
    // grows by its fillet part (104768 at 8 segments), and the walk fans grow by 3 vertices x 8 extra arc steps x 3274
    // corners with both arms (pathwayAudit.test.ts). Offsets, width, run count and topology are unchanged by that edit.
    expect(whole.walls!.positions.length / 3).toBe(1458560);
    expect(whole.border!.positions.length / 3).toBe(729280);
    expect(whole.walk!.positions.length / 3).toBe(189504);
  });
});
