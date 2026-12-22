/*
 * The next-gate bar stands at its own lane's height (Stage 29). On a stacked deck the nearest surface can be the road
 * beneath, so the bar is read with the gate's lane height as the hint, the same as the car.
 */
import { describe, expect, it } from 'vitest';
import { buildLaneGraph, laneSample, successorOf, type LaneGraph, type LanePath } from '../traffic/laneGraph';
import { buildCityNetwork } from '../world/city/cityNetwork';
import { roadElevationFor } from '../world/roadElevation';
import { RACE_EVENTS } from '../race/raceEvents';
import { buildRaceRoute, type RaceRoute } from '../race/raceRoute';
import type { RaceEventDefinition } from '../race/raceTypes';
import { RaceVisualPool, type RaceView } from './raceVisuals';

const cityGraph = buildLaneGraph(buildCityNetwork());

function downstreamSegment(graph: LaneGraph, lane: LanePath, hops: number): LanePath | null {
  let current: LanePath | undefined = lane;
  for (let h = 0; h < hops && current; h += 1) {
    const id = successorOf(current);
    const next = id ? graph.byId.get(id) : undefined;
    if (next?.kind === 'segment') return next;
    current = next;
  }
  return null;
}

/** The same stacked-deck sprint as the route test: a checkpoint on H-7-6-M at a position where the deck and street stack. */
function stackedRoute(): RaceRoute {
  const approach = cityGraph.byId.get('V-7-6:R:0');
  const deck = cityGraph.byId.get('H-7-6-M:F:0');
  if (!approach || !deck) throw new Error('stacked deck lanes are missing');
  const finish = downstreamSegment(cityGraph, deck, 3);
  if (!finish) throw new Error('no segment after the deck');
  const event = {
    ...RACE_EVENTS[0]!,
    id: 'stacked-deck-gate-bar',
    legVia: undefined,
    start: { id: 'start', label: 'Start', laneId: approach.id, s: 89.8 },
    marker: { laneId: approach.id, s: 89.8, sideOffsetMeters: -11.5 },
    checkpoints: [{ id: 'cp-deck', label: 'Deck checkpoint', laneId: deck.id, s: 90.5 }],
    finish: { id: 'finish', label: 'Finish', laneId: finish.id, s: finish.lengthMeters / 2 },
  } as RaceEventDefinition;
  const result = buildRaceRoute(event, cityGraph);
  if (!result.route) throw new Error('stacked route invalid');
  return result.route;
}

/** A controller free roaming, with the given gate as the next gate. It writes the pose the way the controller does. */
function nextGate(route: RaceRoute) {
  return {
    phase: 'FREE_ROAM' as const,
    activeIndex: (): number => -1,
    nextGatePose: (out: { x: number; z: number; yaw: number; heightMeters: number }): boolean => {
      const gate = route.gates[0];
      if (!gate) return false;
      out.x = gate.x;
      out.z = gate.z;
      out.yaw = gate.headingRadians;
      out.heightMeters = gate.heightMeters;
      return true;
    },
  };
}

describe('the next-gate bar stands at its own lane height', () => {
  it('on a stacked deck, the bar takes the deck height, not the street beneath', () => {
    const route = stackedRoute();
    const gate = route.gates[0]!;
    const deck = cityGraph.byId.get('H-7-6-M:F:0')!;
    const own = laneSample(deck, 90.5).y;
    const elevation = roadElevationFor(cityGraph);
    const pool = new RaceVisualPool([route], elevation);
    const view: RaceView = { x: gate.x, z: gate.z, period: null };
    pool.sync(nextGate(route), view);
    const bar = pool.root.getObjectByName('RaceNextGate');
    expect(bar?.position.y).toBeCloseTo(own, 3);
    pool.dispose();
  });
});
