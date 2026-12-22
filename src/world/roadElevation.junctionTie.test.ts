import { describe, expect, it } from 'vitest';
import { buildLaneGraph, type LaneGraph, type LanePath } from '../traffic/laneGraph';
import { buildLoopCityNetwork } from './city/cityNetwork';
import { buildRoadElevation } from './roadElevation';

/**
 * Stage 28Y regression: where a street's first sample meets a junction connector's end, the two lanes are equidistant from a
 * car on the centreline. The lookup used to take whichever lane came first, and the connector's flat end height then held
 * the car just past the port. These tests use the production graph and lookup.
 */

const NORTH = 0;

/** Lane points of the given owner, found by the graph, never by a hard-coded id. */
function lanesOwnedBy(graph: LaneGraph, ownerId: string): LanePath[] {
  return graph.lanes.filter((lane) => lane.ownerId === ownerId);
}

/** The height of the street's own centreline at a plan position on it, by linear interpolation of its samples. */
function streetHeightAt(lane: LanePath, z: number): number {
  for (let i = 1; i < lane.points.length; i += 1) {
    const a = lane.points[i - 1];
    const b = lane.points[i];
    if (!a || !b) continue;
    if (z >= Math.min(a.z, b.z) && z <= Math.max(a.z, b.z) && a.z !== b.z) {
      const t = (z - a.z) / (b.z - a.z);
      return a.y + (b.y - a.y) * t;
    }
  }
  throw new Error(`no street sample brackets z=${z}`);
}

describe('road elevation at a shared junction port (V-7-5 south end)', () => {
  const graph = buildLaneGraph(buildLoopCityNetwork());
  const elevation = buildRoadElevation(graph);
  const street = lanesOwnedBy(graph, 'V-7-5').find((lane) => lane.points.every((p) => Math.abs(p.x - 1000) < 2.5));

  it('finds the V-7-5 lanes and a connector end at the port', () => {
    expect(street).toBeDefined();
    const connectorEnd = graph.lanes.find(
      (lane) => lane.ownerId !== 'V-7-5' && lane.points.some((p) => Math.abs(p.x - 998.2) < 0.01 && Math.abs(p.z - 610.2) < 0.01),
    );
    expect(connectorEnd).toBeDefined();
  });

  it('a car just past the port, on the centreline, reads the street rising surface, not the connector end height', () => {
    if (!street) throw new Error('V-7-5 lane not found');
    const expected = streetHeightAt(street, 611.1);
    const connectorEndHeight = graph.lanes
      .find((lane) => lane.ownerId !== 'V-7-5' && lane.points.some((p) => Math.abs(p.x - 998.2) < 0.01 && Math.abs(p.z - 610.2) < 0.01))
      ?.points.find((p) => Math.abs(p.x - 998.2) < 0.01 && Math.abs(p.z - 610.2) < 0.01)?.y;
    expect(connectorEndHeight).toBeDefined();
    const surface = elevation.surfaceAt(1000, 611.1, NORTH);
    expect(surface).not.toBeNull();
    expect(Math.abs((surface?.heightMeters ?? NaN) - expected)).toBeLessThan(1e-3);
    expect(Math.abs((surface?.heightMeters ?? NaN) - (connectorEndHeight ?? NaN))).toBeGreaterThan(0.05);
  });

  it('a car just past the port reads the rising surface for the whole approach, with no step at the port', () => {
    if (!street) throw new Error('V-7-5 lane not found');
    let previous: number | null = null;
    for (let z = 610.25; z <= 612.5; z += 0.05) {
      const h = elevation.surfaceAt(1000, z, NORTH)?.heightMeters ?? NaN;
      expect(Number.isFinite(h)).toBe(true);
      expect(Math.abs(h - streetHeightAt(street, z))).toBeLessThan(1e-3);
      if (previous !== null) expect(Math.abs(h - previous)).toBeLessThan(0.02);
      previous = h;
    }
  });

  it('a car strictly nearer the connector end still reads the connector end height', () => {
    const connectorEnd = graph.lanes
      .find((lane) => lane.ownerId !== 'V-7-5' && lane.points.some((p) => Math.abs(p.x - 998.2) < 0.01 && Math.abs(p.z - 610.2) < 0.01));
    const end = connectorEnd?.points.find((p) => Math.abs(p.x - 998.2) < 0.01 && Math.abs(p.z - 610.2) < 0.01);
    expect(end).toBeDefined();
    // (998.2, 610.25) is 0.05 m from the connector end and 3.6 m from the street's first sample: the connector is strictly nearer.
    const surface = elevation.surfaceAt(998.2, 610.25, NORTH);
    expect(surface).not.toBeNull();
    expect(Math.abs((surface?.heightMeters ?? NaN) - (end?.y ?? NaN))).toBeLessThan(1e-3);
  });
});
