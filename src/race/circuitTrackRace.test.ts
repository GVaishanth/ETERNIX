import { describe, expect, it } from 'vitest';
import { getWorldDefinition } from '../world/worlds';
import { buildRaceRoute, formatRouteIssues } from './raceRoute';
import { CIRCUIT_TRACK_LAP } from './raceEvents';
import { chooseGoal } from '../navigation/navigationGoal';

/*
 * The test circuit's race (planned: navigation points to the next checkpoint). Its anchors are circuit lanes, so the
 * route is built on the circuit's own lane graph, and the navigation goal during the race is the next checkpoint.
 */

const world = getWorldDefinition('circuit');
const graph = world.lanes;

describe('circuit track race', () => {
  it('builds a valid two-lap circuit route on the circuit lanes', () => {
    if (!graph) throw new Error('circuit has no lane graph');
    const result = buildRaceRoute(CIRCUIT_TRACK_LAP, graph);
    expect(formatRouteIssues(result)).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.route?.cyclic).toBe(true);
    expect(CIRCUIT_TRACK_LAP.laps).toBe(2);
  });

  it('navigates to the next checkpoint while the race runs on the circuit', () => {
    if (!graph) throw new Error('circuit has no lane graph');
    const goal = chooseGoal(graph, {
      phase: 'RACING',
      careerEventId: null,
      checkpoint: { x: 0, z: 0 },
      garage: null,
    });
    expect(goal?.kind).toBe('checkpoint');
  });
});
