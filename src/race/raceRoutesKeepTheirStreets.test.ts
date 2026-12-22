import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../traffic/laneGraph';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { isFarmAccessStreet, isFieldBlockedStreet } from '../world/city/farmLayout';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { LOOP_RACE_EVENTS, RACE_EVENTS } from './raceEvents';
import type { RaceEventDefinition } from './raceTypes';

/*
 * Farm fields close streets (farmLayout.ts). A race must never be routed over a closed street, or its start, checkpoint,
 * finish, or leg anchor would name a lane that is not built. Every anchor of every race is checked here: the Division 1
 * and loop races, and the career races (careerRaces.ts).
 */

function laneStreets(event: RaceEventDefinition): string[] {
  const anchors = [event.start, event.finish, event.marker, ...event.checkpoints];
  if (event.legVia) for (const leg of event.legVia) anchors.push(...leg);
  return anchors.flatMap((anchor) => (anchor ? [anchor.laneId] : []));
}

describe('race streets stay open', () => {
  const graph = buildLaneGraph(buildLoopCityNetwork());

  for (const event of [...RACE_EVENTS, ...LOOP_RACE_EVENTS, ...CAREER_RACE_EVENTS]) {
    it(`${event.id}: no anchor lies on a closed farm street or on a farm access road`, () => {
      for (const laneId of laneStreets(event)) {
        // Lane ids are `H-i-j:F:0` or `V-i-j:R:0`, so the street id is the part before the direction.
        const match = /^([HV])-(-?\d+)-(-?\d+):/.exec(laneId);
        expect(match, laneId).not.toBeNull();
        const orientation = match?.[1] as 'H' | 'V';
        const i = Number(match?.[2]);
        const j = Number(match?.[3]);
        expect(isFieldBlockedStreet(orientation, i, j), `${event.id} anchor ${laneId} is a closed farm street`).toBe(false);
        expect(isFarmAccessStreet(orientation, i, j), `${event.id} anchor ${laneId} is a farm access road`).toBe(false);
        expect(graph.byId.has(laneId), `${event.id} anchor ${laneId} is in the road graph`).toBe(true);
      }
    });
  }
});
