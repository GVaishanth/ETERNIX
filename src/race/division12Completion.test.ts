/*
 * Division 1 and Division 2 races can be finished. Each race is driven by checkpoint teleports: the racer is placed 3 m
 * behind each gate in order, then steps 4.5 m forward through it, the way a car crosses a gate. A teleport is a
 * relocation, so it never counts as a crossing; only the forward step does. The race must then report every gate passed
 * in order, every lap done, and finish on the last gate. A race with a skipped checkpoint must not finish.
 * The events are the ones each division requires, plus its anytime (open) races.
 */
import { describe, expect, it } from 'vitest';
import { careerEventById, divisionById } from '../career/careerCatalogue';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { buildLaneGraph, type LaneGraph } from '../traffic/laneGraph';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildRaceRoute, type RaceRoute } from './raceRoute';
import { createRacerProgress, nearestRouteSample, refreshRouteDistance, stepRacerProgress, type RacerProgress } from './raceProgress';
import type { RaceEventDefinition, RaceGateDef } from './raceTypes';

const TELEPORT_BEFORE_GATE_M = 3;
const CROSS_AFTER_GATE_M = 1.5;

const graph: LaneGraph = buildLaneGraph(buildLoopCityNetwork());

function raceFor(eventId: string): RaceEventDefinition {
  const event = careerEventById(eventId);
  if (!event) throw new Error(`no career event ${eventId}`);
  const race = CAREER_RACE_EVENTS.find((candidate) => candidate.id === event.raceEventId);
  if (!race) throw new Error(`no race ${event.raceEventId} for ${eventId}`);
  return race;
}

function routeOf(event: RaceEventDefinition): RaceRoute {
  const result = buildRaceRoute(event, graph);
  if (!result.route) throw new Error(`route ${event.id} invalid: ${result.issues.map((issue) => issue.message).join('; ')}`);
  return result.route;
}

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
  finishedStep: number | null;
  steps: number;
}

function driveCheckpoints(route: RaceRoute, skip: number | null = null): Drive {
  const grid = route.grid;
  const near = nearestRouteSample(route, grid.x, grid.z, null);
  if (!near) throw new Error('grid is not near the route');
  const progress = createRacerProgress('player', 'player', 'Test driver', grid.x, grid.z, near.d);
  let steps = 0;
  let finishedStep: number | null = null;
  const step = (x: number, z: number): void => {
    steps += 1;
    const result = stepRacerProgress(progress, route, x, z, steps / 60, 1);
    refreshRouteDistance(progress, route);
    if (result.finishedNow) finishedStep ??= steps;
  };
  for (let lap = 0; lap < route.laps; lap += 1) {
    route.gates.forEach((gate, index) => {
      const { before, after } = bracket(gate);
      if (index === skip) {
        step(after.x, after.z);
        return;
      }
      step(before.x, before.z);
      step(after.x, after.z);
    });
  }
  return { progress, finishedStep, steps };
}

const DIVISION_1 = divisionById('division-1-street-origins')!;
const DIVISION_2 = divisionById('division-2-urban-syndicate')!;
const DIVISION_1_EVENTS = [...DIVISION_1.eventIds, ...(DIVISION_1.openEventIds ?? [])];
const DIVISION_2_EVENTS = [...DIVISION_2.eventIds, ...(DIVISION_2.openEventIds ?? [])];

describe.each([
  ['Division 1', DIVISION_1_EVENTS],
  ['Division 2', DIVISION_2_EVENTS],
])('%s races: checkpoint teleports finish every race', (_label, eventIds) => {
  it('every listed event resolves to a race definition', () => {
    for (const eventId of eventIds) expect(() => raceFor(eventId), eventId).not.toThrow();
  });

  it.each(eventIds)('%s: every gate in order, every lap, then finished', (eventId) => {
    const route = routeOf(raceFor(eventId));
    const drive = driveCheckpoints(route);
    const { progress } = drive;
    expect(progress.outOfOrderCount, `${eventId} out of order`).toBe(0);
    expect(progress.relocationsHeld, `${eventId} held relocations`).toBe(0);
    expect(progress.gatesPassed, `${eventId} gates passed`).toBe(route.gates.length * route.laps);
    expect(progress.lapsDone, `${eventId} laps done`).toBe(route.laps);
    expect(progress.finished, `${eventId} finished`).toBe(true);
    expect(progress.finishOrder, `${eventId} finish order`).toBe(1);
    expect(drive.finishedStep, `${eventId} finished on its last step`).toBe(drive.steps);
  });

  it.each(eventIds)('%s: a skipped checkpoint stops the race from finishing', (eventId) => {
    const route = routeOf(raceFor(eventId));
    // The first checkpoint. A race with no checkpoint (a single finish gate) skips its finish instead.
    const checkpoint = route.gates.findIndex((gate) => !gate.closesLap);
    const skip = checkpoint >= 0 ? checkpoint : route.gates.length - 1;
    const drive = driveCheckpoints(route, skip);
    expect(drive.progress.finished, `${eventId} finished with gate ${skip} skipped`).toBe(false);
    if (skip < route.gates.length - 1) {
      // A later gate follows the skipped one, so it is reported as out of order.
      expect(drive.progress.outOfOrderCount, `${eventId} out-of-order count`).toBeGreaterThan(0);
    } else {
      expect(drive.progress.gatesPassed, `${eventId} gates passed with the finish skipped`).toBe(0);
    }
  });

  it.each(eventIds.filter((eventId) => raceFor(eventId).timeLimitSeconds !== null))(
    '%s: the time limit is not shorter than the route at the opponents\' top speed (a necessary condition, not a proof)',
    (eventId) => {
      const race = raceFor(eventId);
      const route = routeOf(race);
      const shortestPossibleSeconds = (route.totalMeters * route.laps) / race.opponentTopSpeedMps;
      expect(race.timeLimitSeconds!, `${eventId} limit vs shortest time`).toBeGreaterThanOrEqual(shortestPossibleSeconds);
    },
  );
});
