/*
 * Division 3 (Highway Collective) race routes. The seven races are on the highway row (row 15, countryside), the highway
 * column (column 4), and the countryside beside them. The Highway Run crosses the loop seam once. Every route is a valid
 * loop route, within the 8 percent grade limit, with its gates in order, and between 5 and 10 km (raceRouteLength.test.ts).
 * Distinct paths for every race are checked in raceRouteDiversity.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { divisionById } from '../career/careerCatalogue';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { buildLaneGraph, type LaneGraph, type LanePath } from '../traffic/laneGraph';
import { WORLD_WRAP_CONFIG } from '../config/worldWrapConfig';
import { CITY_DIVISION3_HIGHWAY_ROW, CITY_HIGHWAY_COLUMN, districtOfCell } from '../world/city/cityLayout';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildRaceRoute, type RaceRoute } from './raceRoute';
import type { RaceEventDefinition } from './raceTypes';

const GRADE_LIMIT = 0.08;
const PERIOD = WORLD_WRAP_CONFIG.periodNodes * 200;
const graph: LaneGraph = buildLaneGraph(buildLoopCityNetwork());
const laneById = new Map<string, LanePath>(graph.lanes.map((lane) => [lane.id, lane]));

/** The Division 3 career races, by their race ids. */
const DIVISION_3_RACE_IDS = [
  'career-highway-run-race',
  'career-column-race',
  'career-overpass-race',
  'career-pond-race',
  'career-barn-race',
  'career-long-haul-race',
  'career-service-race',
] as const;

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

/** Street lanes only (no junctions), as [orientation, i, j] parsed from ids such as H-23-15:F:0 or V--4-3:R:0. */
function streetsOf(route: RaceRoute): Array<{ o: 'H' | 'V'; i: number; j: number }> {
  const out: Array<{ o: 'H' | 'V'; i: number; j: number }> = [];
  for (const laneId of route.laneIds) {
    const m = /^(H|V)-(-?\d+)-(-?\d+):/.exec(laneId);
    if (m) out.push({ o: m[1] as 'H' | 'V', i: Number(m[2]), j: Number(m[3]) });
  }
  return out;
}

function worstGradeOf(route: RaceRoute): number {
  let worst = 0;
  for (const laneId of route.laneIds) {
    const lane = laneById.get(laneId);
    if (!lane) throw new Error(`lane ${laneId} is not in the graph`);
    for (let k = 1; k < lane.points.length; k += 1) {
      const run = (lane.s[k] ?? 0) - (lane.s[k - 1] ?? 0);
      if (run > 0) worst = Math.max(worst, Math.abs((lane.points[k]?.y ?? 0) - (lane.points[k - 1]?.y ?? 0)) / run);
    }
  }
  return worst;
}

describe('Division 3 races: the highway, the column, and the countryside', () => {
  it('the division lists its seven career races, and each one is a race in the game', () => {
    const division = divisionById('division-3-highway-collective');
    expect(division).not.toBeNull();
    expect(division?.status).toBe('open');
    expect(division?.eventIds.length).toBe(7);
    for (const id of DIVISION_3_RACE_IDS) expect(CAREER_RACE_EVENTS.some((event) => event.id === id), id).toBe(true);
  });

  it.each(DIVISION_3_RACE_IDS)('%s builds a valid route with no issues', (id) => {
    const result = buildRaceRoute(raceOf(id), graph);
    expect(result.issues, id).toEqual([]);
    expect(result.valid, id).toBe(true);
    expect(result.route?.laneIds.length ?? 0, id).toBeGreaterThan(0);
  });

  it.each(DIVISION_3_RACE_IDS)('%s is a loop route with the loop period, and its gates are in order', (id) => {
    const route = routeOf(id);
    expect(route.periodMeters).toBe(PERIOD);
    // A circuit's closing gate sits at the loop origin (distance 0), so it is the end of the lap, at the lap's full length.
    const distances = route.gates.map((gate) => (gate.closesLap && (gate.routeDistanceMeters ?? 0) === 0 ? route.totalMeters : gate.routeDistanceMeters ?? 0));
    expect([...distances].sort((a, b) => a - b)).toEqual(distances);
    expect(route.gates.at(-1)?.closesLap).toBe(true);
  });

  it.each(DIVISION_3_RACE_IDS)('%s stays within the 8 percent grade limit', (id) => {
    expect(worstGradeOf(routeOf(id))).toBeLessThanOrEqual(GRADE_LIMIT + 1e-6);
  });

  it.each(DIVISION_3_RACE_IDS.filter((id) => id !== 'career-column-race'))('%s lies in the countryside, not in the city districts', (id) => {
    for (const street of streetsOf(routeOf(id))) {
      expect(districtOfCell(street.i, street.j), `${id} street ${street.o}-${street.i}-${street.j}`).toBe('countryside');
    }
  });

  it('the Highway Run drives mostly along row 15, and crosses the loop seam once', () => {
    const route = routeOf('career-highway-run-race');
    const streets = streetsOf(route);
    const onRow = streets.filter((street) => street.o === 'H' && street.j === CITY_DIVISION3_HIGHWAY_ROW).length;
    expect(onRow / streets.length).toBeGreaterThanOrEqual(0.6);
    // The seam crossing is one jump in the polyline, about one period long.
    let jumps = 0;
    for (let i = 1; i < route.polyline.xs.length; i += 1) {
      const step = Math.hypot((route.polyline.xs[i] ?? 0) - (route.polyline.xs[i - 1] ?? 0), (route.polyline.zs[i] ?? 0) - (route.polyline.zs[i - 1] ?? 0));
      if (step > PERIOD / 2) jumps += 1;
    }
    expect(jumps).toBe(1);
  });

  it('the Column Four Dash drives mostly up highway column 4, with one checkpoint', () => {
    const route = routeOf('career-column-race');
    const streets = streetsOf(route);
    const onColumn = streets.filter((street) => street.o === 'V' && street.i === CITY_HIGHWAY_COLUMN).length;
    expect(onColumn / streets.length).toBeGreaterThanOrEqual(0.6);
    expect(route.gates.map((gate) => gate.id)).toEqual(['cp-1', 'finish']);
  });

  it('keeps each race\'s traffic and time limit', () => {
    expect(raceOf('career-highway-run-race').trafficOnRoute).toBe(true);
    expect(raceOf('career-column-race').trafficOnRoute).toBe(true);
    expect(raceOf('career-highway-run-race').timeLimitSeconds ?? null).toBeNull();
    // 14.2 m/s over the 5.57 km column route.
    expect(raceOf('career-column-race').timeLimitSeconds).toBe(392);
  });
});

describe('Division 3 races: the column', () => {
  // Known gap, reported to the user: the Column Four Dash runs up column 4, which passes residential streets on rows -2 and
  // above. The highway-in-countryside rule holds for the highway race and the other five Division 3 races, not this one.
  it('the Column Four Dash passes residential streets (documented exception to the countryside rule)', () => {
    const streets = streetsOf(routeOf('career-column-race'));
    const residential = streets.filter((street) => districtOfCell(street.i, street.j) === 'residential');
    expect(residential.length).toBeGreaterThan(0);
  });
});
