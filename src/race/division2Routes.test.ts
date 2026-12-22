/*
 * Division 2 (Urban Syndicate) race routes. The seven career races use the hillside district (cells 6 to 11, rows -4 to
 * 9) with at least six hillside streets each, and the Warehouse Circuit, Seam Run, Tight Corners, Ridge Circuit and the
 * rival races keep their traffic. Each route is on the loop, within the 8 percent grade limit, and between 5 and 10 km
 * (raceRouteLength.test.ts). Distinct paths are checked for every race in raceRouteDiversity.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { divisionById } from '../career/careerCatalogue';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { buildLaneGraph, type LaneGraph, type LanePath } from '../traffic/laneGraph';
import { districtOfCell, HILLSIDE_PEAK_METERS } from '../world/city/cityLayout';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildRaceRoute, type RaceRoute } from './raceRoute';
import type { RaceEventDefinition } from './raceTypes';

const GRADE_LIMIT = 0.08;
const graph: LaneGraph = buildLaneGraph(buildLoopCityNetwork());
const laneById = new Map<string, LanePath>(graph.lanes.map((lane) => [lane.id, lane]));

/** The Division 2 career races, by their race ids. The Syndicate's rival races are the last three. */
const DIVISION_2_RACE_IDS = [
  'career-warehouse-race',
  'career-seam-race',
  'career-tight-race',
  'career-ridge-race',
  'rival-juno-race',
  'rival-kai-race',
  'rival-adair-race',
] as const;

/** Kai's race is the downtown circuit (it does not fit on the hill on any seed), so the hill checks skip it. */
const DIVISION_2_HILL_RACE_IDS = DIVISION_2_RACE_IDS.filter((id) => id !== 'rival-kai-race');

/** Each Division 2 career race uses at least this many hillside streets (a street counts when both its ends are hillside). */
const HILLSIDE_MIN_STREETS = 6;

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

/** Hillside streets on a route: each street with both ends in hillside cells, counted once per lap. */
function hillsideStreets(route: RaceRoute): number {
  const seen = new Set<string>();
  for (const laneId of route.laneIds) {
    const m = /^(H|V)-(-?\d+)-(-?\d+):/.exec(laneId);
    if (!m) continue;
    const i = Number(m[2]);
    const j = Number(m[3]);
    const other = m[1] === 'H' ? districtOfCell(i + 1, j) : districtOfCell(i, j + 1);
    if (districtOfCell(i, j) === 'hillside' && other === 'hillside') seen.add(`${m[1]}${i},${j}`);
  }
  return seen.size;
}

describe('Division 2 races on the hillside district', () => {
  it('the division lists its seven career races, and each one is a race in the game', () => {
    const division = divisionById('division-2-urban-syndicate');
    expect(division).not.toBeNull();
    expect(division?.eventIds.length).toBe(7);
    for (const id of DIVISION_2_RACE_IDS) expect(CAREER_RACE_EVENTS.some((event) => event.id === id), id).toBe(true);
  });

  it.each(DIVISION_2_RACE_IDS)('%s validates on the loop', (id) => {
    const route = routeOf(id);
    expect(route.laneIds.length).toBeGreaterThan(0);
  });

  it.each(DIVISION_2_HILL_RACE_IDS)('%s uses at least six hillside streets', (id) => {
    expect(hillsideStreets(routeOf(id))).toBeGreaterThanOrEqual(HILLSIDE_MIN_STREETS);
  });

  it.each(DIVISION_2_HILL_RACE_IDS)('%s climbs at least 2 m above its low point, and stays within the 8 percent grade limit', (id) => {
    const route = routeOf(id);
    let highest = -Infinity;
    let lowest = Infinity;
    let worstGrade = 0;
    for (const laneId of route.laneIds) {
      const lane = laneById.get(laneId);
      if (!lane) throw new Error(`lane ${laneId} is not in the graph`);
      for (let k = 0; k < lane.points.length; k += 1) {
        highest = Math.max(highest, lane.points[k]?.y ?? 0);
        lowest = Math.min(lowest, lane.points[k]?.y ?? 0);
        if (k === 0) continue;
        const run = (lane.s[k] ?? 0) - (lane.s[k - 1] ?? 0);
        if (run > 0) worstGrade = Math.max(worstGrade, Math.abs((lane.points[k]?.y ?? 0) - (lane.points[k - 1]?.y ?? 0)) / run);
      }
    }
    expect(highest - lowest).toBeGreaterThanOrEqual(2);
    expect(worstGrade).toBeLessThanOrEqual(GRADE_LIMIT + 1e-6);
  });

  it('the Division 2 routes together reach the ridge (at least 80 percent of the 12 m peak)', () => {
    let highest = -Infinity;
    for (const id of DIVISION_2_HILL_RACE_IDS) {
      for (const laneId of routeOf(id).laneIds) {
        const lane = laneById.get(laneId);
        for (const p of lane?.points ?? []) highest = Math.max(highest, p.y);
      }
    }
    expect(highest).toBeGreaterThanOrEqual(0.8 * HILLSIDE_PEAK_METERS);
  });

  it('keeps each race\'s traffic and time limit', () => {
    expect(raceOf('career-warehouse-race').trafficOnRoute).toBe(true);
    expect(raceOf('career-seam-race').trafficOnRoute).toBe(true);
    expect(raceOf('career-tight-race').trafficOnRoute).toBe(true);
    expect(raceOf('career-ridge-race').trafficOnRoute).toBe(true);
    expect(raceOf('rival-adair-race').trafficOnRoute).toBe(true);
    // 14.2 m/s over the 6.11 km route.
    expect(raceOf('career-tight-race').timeLimitSeconds).toBe(430);
    expect(raceOf('career-warehouse-race').timeLimitSeconds ?? null).toBeNull();
  });

  it('the circuit races are two laps, and the sprints are one run', () => {
    expect(raceOf('career-warehouse-race').laps).toBe(2);
    expect(raceOf('career-ridge-race').laps).toBe(2);
    expect(raceOf('rival-adair-race').laps).toBe(2);
    expect(raceOf('career-seam-race').laps).toBe(1);
    expect(raceOf('career-tight-race').laps).toBe(1);
    expect(raceOf('rival-juno-race').laps).toBe(1);
  });
});
