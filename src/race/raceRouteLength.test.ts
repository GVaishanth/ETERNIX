/*
 * Race route length, turns, and uniqueness, for every race in the game (career, open, and free roam) on the loop.
 *  - Each race is 5 to 10 km (a circuit's length is all its laps).
 *  - Each route has at least six direction changes (a change between east-west and north-south streets).
 *  - No street is shared by two races, so every race has its own roads.
 *  - Timed races have a limit of about 14.2 m/s over their route (the time limit scales with the route).
 *  - Each division has seven career races and three open races.
 */
import { describe, expect, it } from 'vitest';
import { CAREER_EVENTS, DIVISIONS } from '../career/careerCatalogue';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { buildLaneGraph, type LaneGraph } from '../traffic/laneGraph';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildRaceRoute, type RaceRoute } from './raceRoute';
import { LOOP_RACE_EVENTS, RACE_EVENTS } from './raceEvents';
import type { RaceEventDefinition } from './raceTypes';

const MIN_METERS = 5000;
const MAX_METERS = 10000;
const MIN_TURNS = 6;
const TIMED_SPEED_MPS = 14.2;
const TIME_TOLERANCE_SECONDS = 1.5;

const graph: LaneGraph = buildLaneGraph(buildLoopCityNetwork());
const events: readonly RaceEventDefinition[] = [...RACE_EVENTS, ...LOOP_RACE_EVENTS, ...CAREER_RACE_EVENTS];

function routeOf(event: RaceEventDefinition): RaceRoute {
  const result = buildRaceRoute(event, graph);
  if (!result.route) throw new Error(`route ${event.id} invalid: ${result.issues.map((issue) => issue.message).join('; ')}`);
  return result.route;
}

/** The streets of one lap in order, as [orientation, i, j]. Junction lanes are skipped. */
function streetsOfLap(route: RaceRoute): Array<{ o: 'H' | 'V'; i: number; j: number }> {
  const out: Array<{ o: 'H' | 'V'; i: number; j: number }> = [];
  for (const laneId of route.laneIds) {
    const m = /^(H|V)-(-?\d+)-(-?\d+):/.exec(laneId);
    if (m) out.push({ o: m[1] as 'H' | 'V', i: Number(m[2]), j: Number(m[3]) });
  }
  return out;
}

/** Route length in metres: one lap times the lap count. */
function raceMeters(route: RaceRoute): number {
  return route.totalMeters * route.laps;
}

function directionChanges(route: RaceRoute): number {
  const streets = streetsOfLap(route);
  let changes = 0;
  for (let k = 1; k < streets.length; k += 1) {
    if (streets[k]!.o !== streets[k - 1]!.o) changes += 1;
  }
  return changes;
}

const routes = new Map<string, RaceRoute>(events.map((event) => [event.id, routeOf(event)]));

describe('race routes: length', () => {
  it.each(events.map((event) => [event.id] as const))('%s is 5 to 10 km', (id) => {
    const meters = raceMeters(routes.get(id)!);
    expect(meters).toBeGreaterThanOrEqual(MIN_METERS);
    expect(meters).toBeLessThanOrEqual(MAX_METERS);
  });
});

describe('race routes: turns', () => {
  it.each(events.map((event) => [event.id] as const))('%s has at least six direction changes', (id) => {
    expect(directionChanges(routes.get(id)!)).toBeGreaterThanOrEqual(MIN_TURNS);
  });
});

describe('race routes: uniqueness', () => {
  it('no street is used by two races', () => {
    const owner = new Map<string, string>();
    const clashes: string[] = [];
    for (const event of events) {
      const keys = new Set(streetsOfLap(routes.get(event.id)!).map((s) => `${s.o}${s.i},${s.j}`));
      for (const key of keys) {
        const other = owner.get(key);
        if (other !== undefined && other !== event.id) clashes.push(`${key}: ${other} and ${event.id}`);
        owner.set(key, event.id);
      }
    }
    expect(clashes).toEqual([]);
  });
});

describe('race routes: time limits scale with the route', () => {
  const timed = events.filter((event) => event.timeLimitSeconds !== null && event.timeLimitSeconds !== undefined);

  it('the timed races are the checkpoint, tight, column, free sprint and seam sprint', () => {
    expect(timed.map((event) => event.id).sort()).toEqual(
      ['career-checkpoint-race', 'career-column-race', 'career-tight-race', 'seam-sprint', 'sprint-eastside'].sort(),
    );
  });

  it.each(timed.map((event) => [event.id, event] as const))('%s has about 14.2 m/s over its route', (id, event) => {
    const expected = raceMeters(routes.get(id)!) / TIMED_SPEED_MPS;
    expect(Math.abs((event.timeLimitSeconds ?? 0) - expected)).toBeLessThanOrEqual(TIME_TOLERANCE_SECONDS);
  });

  it('the warm-up objective is about 14.2 m/s over its route', () => {
    const warmup = CAREER_EVENTS.find((event) => event.id === 'career-warmup');
    const expected = raceMeters(routes.get('career-warmup-race')!) / TIMED_SPEED_MPS;
    expect(Math.abs((warmup?.objective?.maxSeconds ?? 0) - expected)).toBeLessThanOrEqual(TIME_TOLERANCE_SECONDS);
  });
});

describe('race routes: division counts', () => {
  it('each division has seven career races and three open races', () => {
    for (const division of DIVISIONS.filter((candidate) => candidate.status === 'open')) {
      expect(division.eventIds.length, division.id).toBe(7);
      expect(division.openEventIds?.length ?? 0, division.id).toBe(3);
    }
  });

  it('every open race is playable at any time, and is not a career requirement', () => {
    const openIds = DIVISIONS.flatMap((division) => division.openEventIds ?? []);
    for (const id of openIds) {
      const event = CAREER_EVENTS.find((candidate) => candidate.id === id);
      expect(event?.anytime, id).toBe(true);
      expect(DIVISIONS.some((division) => division.eventIds.includes(id)), id).toBe(false);
    }
    expect(openIds.length).toBe(9);
  });
});
