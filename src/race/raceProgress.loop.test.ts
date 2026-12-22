import { describe, expect, it } from 'vitest';
import { WORLD_WRAP_CONFIG } from '../config/worldWrapConfig';
import { buildLaneGraph } from '../traffic/laneGraph';
import { buildCityNetwork, buildLoopCityNetwork } from '../world/city/cityNetwork';
import { CITY_NODE_INDEX_MAX, CITY_NODE_INDEX_MIN, nodeX } from '../world/city/cityLayout';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { CIRCUIT_BLOCK, SEAM_SPRINT, SPRINT_EASTSIDE } from './raceEvents';
import { buildRaceRoute, type RaceRoute } from './raceRoute';
import { createRacerProgress, nearestRouteSample, stepRacerProgress, type RacerProgress, type RaceProgressEvent } from './raceProgress';
import type { RaceEventDefinition } from './raceTypes';

/*
 * Race progress on the looping world (Stage D). Every route here sits inside the base domain. A car one period away
 * from a route point is the same car, so progress must not change when the car's logical coordinates are shifted by a
 * whole period, and a wrap must never fire a gate, relocate the racer, or finish a lap.
 */

const PERIOD = WORLD_WRAP_CONFIG.periodNodes * WORLD_WRAP_CONFIG.nodeSpacingMeters;
const loopGraph = buildLaneGraph(buildLoopCityNetwork());
const finiteGraph = buildLaneGraph(buildCityNetwork());

function routeOf(event: RaceEventDefinition, graph: typeof loopGraph): RaceRoute {
  const result = buildRaceRoute(event, graph);
  if (!result.route) throw new Error(`route ${event.id} invalid: ${result.issues.map((i) => i.code).join(',')}`);
  return result.route;
}

const loopCircuit = routeOf(CIRCUIT_BLOCK, loopGraph);
const finiteCircuit = routeOf(CIRCUIT_BLOCK, finiteGraph);
const loopSprint = routeOf(SPRINT_EASTSIDE, loopGraph);

interface Drive {
  racer: RacerProgress;
  events: RaceProgressEvent[];
}

/**
 * Drives one lap along the route polyline. `shift(i)` gives the logical offset added to route point i, so a
 * whole-period shift models a car that is physically on the same place but logically a period away.
 */
function driveLap(route: RaceRoute, shift: (i: number) => { dx: number; dz: number }, startIndex = 0, count?: number): Drive {
  const { xs, zs } = route.polyline;
  const n = xs.length;
  const first = shift(startIndex);
  const racer = createRacerProgress('p', 'player', 'Player', (xs[startIndex] ?? 0) + first.dx, (zs[startIndex] ?? 0) + first.dz, 0);
  const events: RaceProgressEvent[] = [];
  // A cycle closes back to its first point. A sprint stops at its last point, so it never jumps back to the start.
  const steps = count ?? (route.cyclic ? n : n - 1);
  let t = 0;
  for (let k = 1; k <= steps; k += 1) {
    const i = (startIndex + k) % n;
    const s = shift(i);
    t += 0.1;
    const out = stepRacerProgress(racer, route, (xs[i] ?? 0) + s.dx, (zs[i] ?? 0) + s.dz, t, 1);
    events.push(...out.events);
  }
  return { racer, events };
}

const NONE = { dx: 0, dz: 0 };
const WHOLE_PERIOD_EAST = { dx: PERIOD, dz: 0 };
const WHOLE_PERIOD_NORTH = { dx: 0, dz: PERIOD };

function summary(events: readonly RaceProgressEvent[]): string[] {
  return events.map((e) => (e.kind === 'gate-passed' ? `gate:${e.gateId}` : e.kind === 'lap-completed' ? `lap:${e.lap}` : e.kind));
}

describe('race routes on the loop', () => {
  it('marks loop routes with the period and leaves finite routes unmarked', () => {
    expect(loopCircuit.periodMeters).toBe(PERIOD);
    expect(loopSprint.periodMeters).toBe(PERIOD);
    expect(finiteCircuit.periodMeters).toBeUndefined();
  });

  it('keeps the existing loop race routes inside the base domain (the seam routes are tested below)', () => {
    // The base domain is the city's wrap range: nodes CITY_NODE_INDEX_MIN to CITY_NODE_INDEX_MAX (one period).
    // Lanes sit a few metres off the node lines (the road's half-width), so the domain has a 25 m margin.
    const lo = nodeX(CITY_NODE_INDEX_MIN) - 25;
    const hi = nodeX(CITY_NODE_INDEX_MAX) + 25;
    // The seam routes cross the seam on purpose, so they are checked in the seam tests instead.
    const seamRoutes = new Set(['career-highway-run-race', 'seam-sprint']);
    const inside = CAREER_RACE_EVENTS.filter((event) => !seamRoutes.has(event.id));
    for (const event of [SPRINT_EASTSIDE, CIRCUIT_BLOCK, ...inside]) {
      const route = routeOf(event, loopGraph);
      for (let i = 0; i < route.polyline.xs.length; i += 1) {
        expect(route.polyline.xs[i] ?? NaN, `${event.id} x at ${i}`).toBeGreaterThanOrEqual(lo);
        expect(route.polyline.xs[i] ?? NaN, `${event.id} x at ${i}`).toBeLessThan(hi);
        expect(route.polyline.zs[i] ?? NaN, `${event.id} z at ${i}`).toBeGreaterThanOrEqual(lo);
        expect(route.polyline.zs[i] ?? NaN, `${event.id} z at ${i}`).toBeLessThan(hi);
      }
    }
  });

  it('the highway run is a valid loop route that crosses the east seam on row 14 and keeps its gates in order', () => {
    const event = CAREER_RACE_EVENTS.find((candidate) => candidate.id === 'career-highway-run-race');
    if (!event) throw new Error('career-highway-run-race is missing');
    const route = routeOf(event, loopGraph);
    expect(route.periodMeters).toBe(PERIOD);
    // The run crosses the seam on row 14: H-23-14 (node 23, last east of the seam) is followed by H--6-14 (node -6, west of it).
    expect(route.laneIds).toContain('H-23-14:F:0');
    expect(route.laneIds).toContain('H--6-14:F:0');
    let jumps = 0;
    for (let i = 1; i < route.polyline.xs.length; i += 1) {
      const step = Math.hypot((route.polyline.xs[i] ?? 0) - (route.polyline.xs[i - 1] ?? 0), (route.polyline.zs[i] ?? 0) - (route.polyline.zs[i - 1] ?? 0));
      if (step > PERIOD / 2) jumps += 1;
    }
    expect(jumps).toBe(1);
    // The toll gate, two checkpoints, and the finish.
    expect(route.gates.map((g) => g.id)).toEqual(['cp-1', 'cp-2', 'cp-3', 'finish']);
    expect(route.gates[0]?.routeDistanceMeters ?? 0).toBeGreaterThan(200);
  });

  it('gives the same route length on the loop as on the finite city', () => {
    expect(loopCircuit.totalMeters).toBeCloseTo(finiteCircuit.totalMeters, 6);
  });

  it('the seam sprint is a valid loop route that crosses the east seam, with its gate after the seam', () => {
    const route = routeOf(SEAM_SPRINT, loopGraph);
    expect(route.periodMeters).toBe(PERIOD);
    // The sprint starts three streets short of the seam (H-20-5, H-21-5, H-22-5). It crosses at node 24 = node -6: H-23-5, then
    // the junction J--6-5 turning north (west>north), then J--6-6 turning east, and on along H--6-6.
    expect(route.laneIds).toContain('H-23-5:F:0');
    expect(route.laneIds).toContain('H--6-6:F:0');
    // The seam junction turns north at the crossing: J--6-5 west>north.
    expect(route.laneIds).toContain('J--6-5:west>north:0');
    // The polyline steps from one side of the seam to the other once: a single segment about one period long.
    let jumps = 0;
    for (let i = 1; i < route.polyline.xs.length; i += 1) {
      const step = Math.hypot((route.polyline.xs[i] ?? 0) - (route.polyline.xs[i - 1] ?? 0), (route.polyline.zs[i] ?? 0) - (route.polyline.zs[i - 1] ?? 0));
      if (step > PERIOD / 2) jumps += 1;
    }
    expect(jumps).toBe(1);
    expect(route.gates.map((g) => g.id)).toEqual(['cp-1', 'finish']);
    expect(route.gates[0]?.routeDistanceMeters ?? 0).toBeGreaterThan(200);
  });
});

describe('the seam sprint at the seam', () => {
  const route = routeOf(SEAM_SPRINT, loopGraph);

  it('a point on the same street far from the route is not matched through the seam segment', () => {
    // (0, -201.8) lies on the east-west street, which is not part of this route. The route's nearest point is about
    // 800 m away. A seam segment, if it were searched, would put this point at distance 0.
    const near = nearestRouteSample(route, 0, -201.8, null);
    expect(near).not.toBeNull();
    expect(near?.distance ?? 0).toBeGreaterThan(100);
  });

  it('a car driven through the seam finishes at the finish gate: no relocation, each gate once, no lost distance', () => {
    // The logical position keeps increasing past the seam, so the points after it are one period further east.
    const xs = route.polyline.xs;
    let seamAt = -1;
    for (let i = 1; i < xs.length; i += 1) {
      if (Math.abs((xs[i] ?? 0) - (xs[i - 1] ?? 0)) > PERIOD / 2) seamAt = i;
    }
    expect(seamAt).toBeGreaterThan(0);
    const drive = driveLap(route, (i) => (i >= seamAt ? { dx: PERIOD, dz: 0 } : NONE));
    expect(drive.racer.finished).toBe(true);
    expect(drive.racer.relocations).toBe(0);
    expect(drive.racer.relocationsHeld).toBe(0);
    expect(summary(drive.events)).toEqual(['gate:cp-1', 'gate:finish', 'finished']);
    // The race ends at the finish gate. The route runs on to the end of the last lane, as the sprint does.
    const finishAt = route.gates[route.gates.length - 1]?.routeDistanceMeters ?? Infinity;
    expect(drive.racer.travelledMeters).toBeGreaterThan(finishAt - 3);
    expect(drive.racer.travelledMeters).toBeLessThan(finishAt + 3);
  });

  it('the route distance grows across the seam: the far side is later on the route', () => {
    // The points either side of the seam, taken from the route itself: the last point before the jump, and a few metres past
    // it. The first point after the jump is the same place as the last one before it, so it has the same route distance.
    const xs = route.polyline.xs;
    const zs = route.polyline.zs;
    let seamAt = -1;
    for (let i = 1; i < xs.length; i += 1) {
      if (Math.abs((xs[i] ?? 0) - (xs[i - 1] ?? 0)) > PERIOD / 2) seamAt = i;
    }
    expect(seamAt).toBeGreaterThan(0);
    const before = nearestRouteSample(route, xs[seamAt - 1] ?? 0, zs[seamAt - 1] ?? 0, null);
    const after = nearestRouteSample(route, xs[seamAt + 2] ?? 0, zs[seamAt + 2] ?? 0, null);
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(before?.distance ?? Infinity).toBeLessThan(1);
    expect(after?.distance ?? Infinity).toBeLessThan(1);
    expect(after?.d ?? 0).toBeGreaterThan(before?.d ?? Infinity);
  });
});

describe('race progress on the loop', () => {
  it('a lap on the loop passes the same gates as a lap in the finite city', () => {
    const loop = driveLap(loopCircuit, () => NONE);
    const finite = driveLap(finiteCircuit, () => NONE);
    expect(summary(loop.events)).toEqual(summary(finite.events));
    expect(loop.events.some((e) => e.kind === 'gate-passed')).toBe(true);
  });

  it('a car one period away from every route point makes the same progress', () => {
    const base = driveLap(loopCircuit, () => NONE);
    const east = driveLap(loopCircuit, () => WHOLE_PERIOD_EAST);
    const north = driveLap(loopCircuit, () => WHOLE_PERIOD_NORTH);
    expect(summary(east.events)).toEqual(summary(base.events));
    expect(summary(north.events)).toEqual(summary(base.events));
    expect(east.racer.relocations).toBe(0);
    expect(north.racer.relocations).toBe(0);
    expect(east.racer.lapsDone).toBe(base.racer.lapsDone);
  });

  it('a wrap in the middle of a lap changes nothing and is not a relocation', () => {
    const n = loopCircuit.polyline.xs.length;
    const half = Math.floor(n / 2);
    const base = driveLap(loopCircuit, () => NONE);
    const jumped = driveLap(loopCircuit, (i) => (i >= half ? WHOLE_PERIOD_EAST : NONE));
    expect(summary(jumped.events)).toEqual(summary(base.events));
    expect(jumped.racer.relocations).toBe(0);
    expect(jumped.racer.gatesPassed).toBe(base.racer.gatesPassed);
    expect(jumped.racer.lapsDone).toBe(base.racer.lapsDone);
  });

  it('a wrap at the start line does not fire a gate or finish a lap', () => {
    // Park on the start line and flip the logical position by whole periods, without moving. Nothing may happen.
    const start = driveLap(loopCircuit, () => NONE, 0, 0);
    const racer = start.racer;
    const xs = loopCircuit.polyline.xs[0] ?? 0;
    const zs = loopCircuit.polyline.zs[0] ?? 0;
    const events: RaceProgressEvent[] = [];
    let t = 0;
    for (const sign of [1, -1, 1, 1, -1]) {
      t += 0.1;
      const out = stepRacerProgress(racer, loopCircuit, xs + sign * PERIOD, zs, t, 1);
      events.push(...out.events);
    }
    expect(summary(events)).toEqual([]);
    expect(racer.lapsDone).toBe(0);
    expect(racer.finished).toBe(false);
  });

  it('a wrap just before the start line does not finish the race', () => {
    // Stop on the last point before the line, then the logical position jumps a period in place. No gate, no lap.
    const last = loopCircuit.polyline.xs.length - 1;
    const short = driveLap(loopCircuit, () => NONE, 0, last);
    const xs = loopCircuit.polyline.xs[last] ?? 0;
    const zs = loopCircuit.polyline.zs[last] ?? 0;
    const out = stepRacerProgress(short.racer, loopCircuit, xs + PERIOD, zs, 50, 1);
    expect(out.events.filter((e) => e.kind === 'lap-completed' || e.kind === 'finished')).toEqual([]);
    expect(short.racer.lapsDone).toBe(0);
    expect(short.racer.finished).toBe(false);
  });

  it('the sprint on the loop finishes once, as it does in the finite city', () => {
    const drive = driveLap(loopSprint, () => NONE);
    expect(drive.racer.finished).toBe(true);
    expect(drive.events.filter((e) => e.kind === 'finished')).toHaveLength(1);
  });
});

describe('the Barn Run finish, on the base-domain edge', () => {
  // The finish line sits exactly on the base origin, and its lanes run up to 10 m south of it. The progress code folds
  // the car into the base domain, so a car on those lanes is presented at about z = 4390, while the gate and the route
  // stay at z < -1600. Gate and route must be compared in one frame, or the finish is never acknowledged.
  const barnEvent = CAREER_RACE_EVENTS.find((event) => event.id === 'career-barn-race');
  if (!barnEvent) throw new Error('career-barn-race is missing');
  const barn = routeOf(barnEvent, loopGraph);
  const edge = WORLD_WRAP_CONFIG.baseOriginMeters;
  const finishedRun = ['gate:cp-1', 'gate:cp-2', 'gate:finish', 'finished'];

  it('the finish line is on the base edge, with lanes on the far side of that edge approaching it', () => {
    const finish = barn.gates.find((gate) => gate.id === 'finish');
    expect(finish?.z ?? NaN).toBeCloseTo(edge, 6);
    const south = barn.polyline.zs.some((z, i) => z < edge - 0.5 && (barn.polyline.xs[i] ?? 0) > 3600);
    expect(south).toBe(true);
  });

  it('a car on the lane south of the edge passes the three gates in order and finishes', () => {
    const drive = driveLap(barn, () => NONE);
    expect(summary(drive.events)).toEqual(finishedRun);
    expect(drive.racer.finished).toBe(true);
    expect(drive.racer.relocations).toBe(0);
    expect(drive.racer.outOfOrderCount).toBe(0);
  });

  it('the same car one period north (the wrapped form of every lane point) finishes the same way', () => {
    const drive = driveLap(barn, () => WHOLE_PERIOD_NORTH);
    expect(summary(drive.events)).toEqual(finishedRun);
    expect(drive.racer.relocations).toBe(0);
  });

  it('a car whose south-of-edge lane is presented one period north, and nothing else, finishes the same way', () => {
    const drive = driveLap(barn, (i) => ((barn.polyline.zs[i] ?? 0) < edge ? { dx: 0, dz: PERIOD } : NONE));
    expect(summary(drive.events)).toEqual(finishedRun);
    expect(drive.racer.relocations).toBe(0);
  });

  it('the nearest route point agrees across the edge: the same place in either representation has the same route distance', () => {
    const i = barn.polyline.zs.findIndex((z, k) => z < edge - 0.5 && (barn.polyline.xs[k] ?? 0) > 3700);
    expect(i).toBeGreaterThan(0);
    const x = barn.polyline.xs[i] ?? 0;
    const z = barn.polyline.zs[i] ?? 0;
    const raw = nearestRouteSample(barn, x, z, null);
    const wrapped = nearestRouteSample(barn, x, z + PERIOD, null);
    expect(raw?.distance ?? Infinity).toBeLessThan(0.01);
    expect(wrapped?.distance ?? Infinity).toBeLessThan(0.01);
    expect(Math.abs((wrapped?.d ?? NaN) - (barn.polyline.ds[i] ?? NaN))).toBeLessThan(0.01);
  });

  it('a non-seam control: the same route on the finite city passes the same gates in the same order', () => {
    const finiteEvent = routeOf(barnEvent, finiteGraph);
    const drive = driveLap(finiteEvent, () => NONE);
    expect(summary(drive.events)).toEqual(finishedRun);
    expect(drive.racer.relocations).toBe(0);
  });
});
