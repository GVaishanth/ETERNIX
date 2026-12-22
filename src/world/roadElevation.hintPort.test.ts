import { describe, expect, it } from 'vitest';
import { buildLaneGraph, type LaneGraph, type LanePath } from '../traffic/laneGraph';
import { buildLoopCityNetwork } from './city/cityNetwork';
import { buildRoadElevation } from './roadElevation';

/**
 * Stage 28Z regression. A car between two samples of its own lane, with its current height as the hint, must read the height
 * of its own lane's surface there. The hint branch used to compare each candidate lane by its nearest sample. A junction
 * connector's port sample could then match the hint as well as the lane itself, so the car read the port's height, up to
 * about half a grade step away. These tests use the production network, graph (with spurs, as the game builds it) and lookup.
 */

const SEGMENT_OWNERS = ['L-7-6', 'L-11-6', 'H-7-6-M', 'H-10-6-M'] as const;
/** Lookup tolerance, metres. The lookup interpolates the surface, so a midpoint should match within a millimetre. */
const TOLERANCE_METERS = 0.001;

function lanesOwnedBy(graph: LaneGraph, ownerId: string): LanePath[] {
  return graph.lanes.filter((lane) => lane.ownerId === ownerId);
}

/** Simulation yaw of the direction of travel from a to b (forward = sin, cos). */
function yawAlong(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.atan2(b.x - a.x, b.z - a.z);
}

describe('road elevation between samples of a lane with a hint (Stage 28Z)', () => {
  const graph = buildLaneGraph(buildLoopCityNetwork(), { includeSpurs: true });
  const elevation = buildRoadElevation(graph);

  for (const owner of SEGMENT_OWNERS) {
    it(`reads ${owner} at the midpoint of each of its sample pairs, given its own height as the hint`, () => {
      const lanes = lanesOwnedBy(graph, owner);
      expect(lanes.length).toBeGreaterThan(0);
      let checked = 0;
      let worst = 0;
      for (const lane of lanes) {
        for (let i = 0; i + 1 < lane.points.length; i += 1) {
          const a = lane.points[i];
          const b = lane.points[i + 1];
          if (!a || !b) continue;
          const x = (a.x + b.x) / 2;
          const z = (a.z + b.z) / 2;
          const y = (a.y + b.y) / 2;
          const surface = elevation.surfaceAt(x, z, yawAlong(a, b), y);
          expect(surface, `${owner} midpoint ${i} in reach`).not.toBeNull();
          const error = Math.abs((surface?.heightMeters ?? NaN) - y);
          worst = Math.max(worst, error);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(0);
      expect(worst, `${owner} worst midpoint error over ${checked} midpoints`).toBeLessThanOrEqual(TOLERANCE_METERS);
    });
  }
});
