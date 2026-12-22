import { describe, expect, it } from 'vitest';
import type { LaneGraph, LanePath } from '../traffic/laneGraph';
import { shortestFreeRoute } from './navigationFreeRoute';

/*
 * Navigation ignores traffic direction. A one-way chain A -> B -> C (successors only) can still be routed backward, from
 * C to A, the wrong way. The route is the shortest by metres, and each lane carries the direction it is driven in.
 */

function lane(id: string, lengthMeters: number, successorIds: string[]): LanePath {
  return { id, lengthMeters, successorIds } as unknown as LanePath;
}

function graphOf(lanes: LanePath[]): LaneGraph {
  return { lanes, byId: new Map(lanes.map((item) => [item.id, item])) };
}

describe('navigation route ignores traffic direction', () => {
  // A one-way chain: A -> B -> C. Nothing returns from C to A by the successor edges.
  const oneWay = graphOf([lane('A', 100, ['B']), lane('B', 100, ['C']), lane('C', 100, [])]);

  it('drives forward along the chain when the goal is ahead', () => {
    const route = shortestFreeRoute(oneWay, { laneId: 'A', s: 10 }, { laneId: 'C', s: 50 });
    expect(route?.laneIds).toEqual(['A', 'B', 'C']);
    expect(route?.forwards).toEqual([true, true, true]);
    expect(route?.metres).toBeCloseTo(90 + 100 + 50, 6);
  });

  it('takes the wrong way down a one-way chain when the goal is behind', () => {
    const route = shortestFreeRoute(oneWay, { laneId: 'C', s: 20 }, { laneId: 'A', s: 60 });
    expect(route?.laneIds).toEqual(['C', 'B', 'A']);
    expect(route?.forwards).toEqual([false, false, false]);
    // From C at 20 m back to the start of C (20 m), all of B (100 m), then A from its end back to 60 m (40 m).
    expect(route?.metres).toBeCloseTo(20 + 100 + 40, 6);
  });

  it('reaches a goal on the start lane directly, in the direction that points at it', () => {
    const forwardRoute = shortestFreeRoute(oneWay, { laneId: 'B', s: 10 }, { laneId: 'B', s: 70 });
    expect(forwardRoute?.laneIds).toEqual(['B']);
    expect(forwardRoute?.forwards).toEqual([true]);
    expect(forwardRoute?.metres).toBeCloseTo(60, 6);
    const backRoute = shortestFreeRoute(oneWay, { laneId: 'B', s: 70 }, { laneId: 'B', s: 10 });
    expect(backRoute?.laneIds).toEqual(['B']);
    expect(backRoute?.forwards).toEqual([false]);
    expect(backRoute?.metres).toBeCloseTo(60, 6);
  });

  it('returns null when the lanes are not connected at all', () => {
    const apart = graphOf([lane('A', 100, []), lane('Z', 100, [])]);
    expect(shortestFreeRoute(apart, { laneId: 'A', s: 0 }, { laneId: 'Z', s: 0 })).toBeNull();
  });
});
