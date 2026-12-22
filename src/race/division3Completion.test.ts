/*
 * Division 3 races can be finished. Each race is driven by checkpoint teleports: the racer is placed 3 m behind each
 * gate in order, then steps 4.5 m forward through it, the way a car crosses a gate. A teleport is a relocation, so it
 * never counts as a crossing; only the forward step does. The race must then report every gate passed in order, every
 * lap done, and finished on the last gate. A race with a skipped checkpoint must not finish.
 */
import { describe, expect, it } from 'vitest';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { buildLaneGraph, type LaneGraph } from '../traffic/laneGraph';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildRaceRoute, type RaceRoute } from './raceRoute';
import { createRacerProgress, nearestRouteSample, refreshRouteDistance, stepRacerProgress, type RacerProgress } from './raceProgress';
import type { RaceEventDefinition, RaceGateDef } from './raceTypes';

const DIVISION_3_RACE_IDS = [
  'career-highway-run-race',
  'career-column-race',
  'career-overpass-race',
  'career-pond-race',
  'career-barn-race',
  'career-long-haul-race',
  'career-service-race',
] as const;

const TELEPORT_BEFORE_GATE_M = 3;
const CROSS_AFTER_GATE_M = 1.5;

const graph: LaneGraph = buildLaneGraph(buildLoopCityNetwork());

function raceOf(id: string): RaceEventDefinition {
  const event = CAREER_RACE_EVENTS.find((candidate) => candidate.id === id);
  if (!event) throw new Error(`no race ${id}`);
  return event;
}

function routeOf(id: string): RaceRoute {
  const result = buildRaceRoute(raceOf(id), graph);
  if (!result.route) throw new Error(`route ${id} invalid: ${result.issues.map((issue) => issue.message).join('; ')}`);
  return result.route;
}

/** The two points that bracket a gate along its travel direction: `before` is behind the line, `after` is in front. */
function bracket(gate: RaceGateDef): { before: { x: number; z: number }; after: { x: number; z: number } } {
  const fx = Math.sin(gate.headingRadians);
  const fz = Math.cos(gate.headingRadians);
  return {
    before: { x: gate.x - fx * TELEPORT_BEFORE_GATE_M, z: gate.z - fz * TELEPORT_BEFORE_GATE_M },
    after: { x: gate.x + fx * CROSS_AFTER_GATE_M, z: gate.z + fz * CROSS_AFTER_GATE_M },
  };
}

interface Drive {
  progress: RacerProgress;
  finishedAt: number | null;
  finishedStep: number | null;
  steps: number;
}

/**
 * Places the racer at the grid, then visits each gate in order (laps times for a circuit). `skip` names a gate index to
 * teleport past without crossing it. Returns the racer's final progress and the step at which it finished, if it did.
 */
function driveCheckpoints(route: RaceRoute, skip: number | null = null): Drive {
  const grid = route.grid;
  const near = nearestRouteSample(route, grid.x, grid.z, null);
  if (!near) throw new Error('grid is not near the route');
  const progress = createRacerProgress('player', 'player', 'Test driver', grid.x, grid.z, near.d);
  let steps = 0;
  let finishedStep: number | null = null;
  const step = (x: number, z: number): boolean => {
    steps += 1;
    const result = stepRacerProgress(progress, route, x, z, steps / 60, 1);
    refreshRouteDistance(progress, route);
    if (result.finishedNow) finishedStep ??= steps;
    return result.finishedNow;
  };
  for (let lap = 0; lap < route.laps; lap += 1) {
    route.gates.forEach((gate, index) => {
      const { before, after } = bracket(gate);
      if (index === skip) {
        // Teleport past this gate, to the far side of it, without crossing it.
        step(after.x, after.z);
        return;
      }
      step(before.x, before.z);
      step(after.x, after.z);
    });
  }
  return { progress, finishedAt: progress.finishTime, finishedStep, steps };
}

describe('Division 3 races: checkpoint teleports finish every race', () => {
  it.each(DIVISION_3_RACE_IDS)('%s: every gate in order, every lap, then finished', (id) => {
    const route = routeOf(id);
    const drive = driveCheckpoints(route);
    const { progress } = drive;
    expect(progress.outOfOrderCount, `${id} out of order`).toBe(0);
    expect(progress.gatesPassed, `${id} gates passed`).toBe(route.gates.length * route.laps);
    expect(progress.lapsDone, `${id} laps done`).toBe(route.laps);
    expect(progress.finished, `${id} finished`).toBe(true);
    expect(progress.finishOrder, `${id} finish order`).toBe(1);
    // The race ends on the step of the last gate, not earlier.
    expect(drive.finishedStep, `${id} finished on its last step`).toBe(drive.steps);
  });

  it.each(DIVISION_3_RACE_IDS)('%s: a skipped checkpoint stops the race from finishing', (id) => {
    const route = routeOf(id);
    // Skip the first checkpoint: the first gate that does not close a lap. The finish line comes after it, so the race
    // must report that line as out of order and must not finish.
    const skip = route.gates.findIndex((gate) => !gate.closesLap);
    expect(skip, `${id} has a checkpoint`).toBeGreaterThanOrEqual(0);
    const drive = driveCheckpoints(route, skip);
    expect(drive.progress.finished, `${id} finished with checkpoint ${skip} skipped`).toBe(false);
    expect(drive.progress.outOfOrderCount, `${id} out-of-order count`).toBeGreaterThan(0);
  });
});
