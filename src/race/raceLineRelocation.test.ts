import { beforeAll, describe, expect, it } from 'vitest';
import { VEHICLE_CONFIG } from '../config/vehicleConfig';
import { GameSimulation } from '../engine/gameSimulation';
import { buildRoadBoundary } from '../simulation/roadBoundary';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildLaneGraph } from '../traffic/laneGraph';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { RaceController } from './raceController';
import { createRacerProgress, refreshRouteDistance, stepRacerProgress } from './raceProgress';
import type { RaceRoute } from './raceRoute';

/*
 * Regression: a stuck or off-road recovery relocates the car to the nearest lane pose. When that pose lies just past
 * the circuit's start/finish line, the racer used to be held at the line, and the line could only be counted by
 * driving a whole lap back to it. On lap 2 that stranded the race at Start / Finish. The line is now credited when the
 * car was close to it before the relocation. A far relocation still holds.
 */

let route: RaceRoute;

/** The route point at a route distance, on the polyline (lane centre). */
function pointAt(distance: number): { x: number; z: number } {
  const { xs, zs, ds } = route.polyline;
  const L = route.totalMeters;
  const d = ((distance % L) + L) % L;
  let k = 0;
  while (k + 1 < ds.length && (ds[k + 1] ?? 0) <= d) k += 1;
  return { x: xs[k] ?? 0, z: zs[k] ?? 0 };
}

function racerAt(distance: number, gatesPassed: number, lapsDone: number) {
  const p = pointAt(distance);
  const progress = createRacerProgress('p', 'player', 'Driver', p.x, p.z, distance);
  progress.gatesPassed = gatesPassed;
  progress.lapsDone = lapsDone;
  refreshRouteDistance(progress, route);
  return progress;
}

beforeAll(() => {
  const network = buildLoopCityNetwork();
  const boundary = buildRoadBoundary(network);
  const graph = buildLaneGraph(network);
  const event = CAREER_RACE_EVENTS.find((e) => e.id === 'career-warehouse-race');
  if (!event) throw new Error('Warehouse race is missing');
  const controller = new RaceController(new GameSimulation(VEHICLE_CONFIG, { boundary }), graph, boundary, [event]);
  route = controller.routes[0] as RaceRoute;
}, 60_000);

describe('relocation past the circuit start/finish line', () => {
  it('credits the line on lap 2 when the car was close to it, so the race can finish', () => {
    // Lap 2: Checkpoint A and B passed (5 gates). The next gate is the line. Stuck 4 m before it, then relocated 12 m past.
    const p = racerAt(route.totalMeters - 4, 5, 1);
    const after = pointAt(12);
    const result = stepRacerProgress(p, route, after.x, after.z, 100, 1);
    expect(result.finishedNow).toBe(true);
    expect(p.finished).toBe(true);
    expect(p.lapsDone).toBe(2);
    expect(result.events.some((e) => e.kind === 'finished')).toBe(true);
  });

  it('credits the line on lap 1 and expects Checkpoint A next', () => {
    const p = racerAt(route.totalMeters - 4, 2, 0);
    const after = pointAt(12);
    const result = stepRacerProgress(p, route, after.x, after.z, 60, 1);
    expect(p.finished).toBe(false);
    expect(p.lapsDone).toBe(1);
    expect(p.gatesPassed).toBe(3);
    expect(result.events.some((e) => e.kind === 'lap-completed')).toBe(true);
    expect(result.events.some((e) => e.kind === 'relocation-held')).toBe(false);
  });

  it('keeps the hold for a far relocation, so a long jump cannot skip the line', () => {
    const p = racerAt(route.totalMeters - 900, 5, 1);
    const after = pointAt(12);
    const result = stepRacerProgress(p, route, after.x, after.z, 100, 1);
    expect(p.finished).toBe(false);
    expect(p.gatesPassed).toBe(5);
    expect(result.events).toEqual([{ kind: 'relocation-held', racerId: 'p', gateId: 'start-finish' }]);
  });

  it('a relocation past the line before the first gate is silent, as a launch is', () => {
    const p = racerAt(route.totalMeters - 4, 0, 0);
    const after = pointAt(12);
    const result = stepRacerProgress(p, route, after.x, after.z, 1, 1);
    expect(result.events).toEqual([]);
    expect(p.lapsDone).toBe(0);
    expect(p.gatesPassed).toBe(0);
  });
});
