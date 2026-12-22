/*
 * Race gates carry the height of their own lane (Stage 29). A gate is drawn on the road its lane runs along. Where a
 * deck stacks over a street, the nearest surface can be the street beneath, so the height comes from the lane.
 */
import { describe, expect, it } from 'vitest';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { laneSample, successorOf, type LaneGraph, type LanePath } from '../traffic/laneGraph';
import { buildLaneGraph } from '../traffic/laneGraph';
import { buildCityNetwork, buildLoopCityNetwork } from '../world/city/cityNetwork';
import { roadElevationFor } from '../world/roadElevation';
import { CIRCUIT_TRACK_LAP, LOOP_RACE_EVENTS, RACE_EVENTS } from './raceEvents';
import { buildRaceRoute } from './raceRoute';
import type { RaceEventDefinition } from './raceTypes';

const cityGraph = buildLaneGraph(buildCityNetwork());
const loopGraph = buildLaneGraph(buildLoopCityNetwork());

/** The first segment (not a connector) reached downstream of `lane`, through up to `hops` junctions. */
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

/** A sprint from a street onto the elevated H-7-6-M deck, with its checkpoint on the deck at a position that stacks. */
function stackedDeckEvent(graph: LaneGraph): RaceEventDefinition {
  const approach = graph.byId.get('V-7-6:R:0');
  const deck = graph.byId.get('H-7-6-M:F:0');
  if (!approach || !deck) throw new Error('stacked deck lanes are missing');
  const finish = downstreamSegment(graph, deck, 3);
  if (!finish) throw new Error('no segment after the deck');
  return {
    ...RACE_EVENTS[0]!,
    id: 'stacked-deck-probe',
    legVia: undefined,
    start: { id: 'start', label: 'Start', laneId: approach.id, s: 89.8 },
    marker: { laneId: approach.id, s: 89.8, sideOffsetMeters: -11.5 },
    checkpoints: [{ id: 'cp-deck', label: 'Deck checkpoint', laneId: deck.id, s: 90.5 }],
    finish: { id: 'finish', label: 'Finish', laneId: finish.id, s: finish.lengthMeters / 2 },
  } as RaceEventDefinition;
}

describe('race gates carry their own lane height', () => {
  it('every gate of every shipped route has the height of the lane it is placed on', () => {
    const events = [...RACE_EVENTS, ...CAREER_RACE_EVENTS, ...LOOP_RACE_EVENTS, CIRCUIT_TRACK_LAP];
    let checked = 0;
    for (const graph of [cityGraph, loopGraph]) {
      for (const event of events) {
        const result = buildRaceRoute(event, graph);
        if (!result.route) continue;
        const anchors = [...event.checkpoints, event.finish];
        result.route.gates.forEach((gate, index) => {
          const anchor = anchors[index];
          const lane = anchor ? graph.byId.get(anchor.laneId) : undefined;
          if (!anchor || !lane) throw new Error(`gate ${gate.id} of ${event.id} has no lane`);
          expect(gate.heightMeters).toBeCloseTo(laneSample(lane, anchor.s).y, 9);
          checked += 1;
        });
      }
    }
    expect(checked).toBeGreaterThan(100);
  }, 120000);

  it('a gate on a stacked deck is built at the deck height, and the production lookup reads that height with the hint', () => {
    const result = buildRaceRoute(stackedDeckEvent(cityGraph), cityGraph);
    expect(result.valid).toBe(true);
    const gate = result.route!.gates[0]!;
    const deck = cityGraph.byId.get('H-7-6-M:F:0')!;
    const own = laneSample(deck, 90.5).y;
    expect(gate.heightMeters).toBeCloseTo(own, 9);
    // Precondition: this position really stacks. The lookup with no hint reads something other than the deck here.
    const elevation = roadElevationFor(cityGraph);
    const unhinted = elevation.surfaceAt(gate.x, gate.z, gate.headingRadians)?.heightMeters ?? 0;
    expect(Math.abs(unhinted - own)).toBeGreaterThan(1);
    const hinted = elevation.surfaceAt(gate.x, gate.z, gate.headingRadians, gate.heightMeters)?.heightMeters ?? 0;
    expect(hinted).toBeCloseTo(own, 3);
  }, 120000);
});
