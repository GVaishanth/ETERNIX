import type { LaneGraph } from '../traffic/laneGraph';

/*
 * The navigation route ignores traffic direction. A car may take any lane in either travel direction: forward along a
 * lane's successor chain, or backward (the wrong way) along it. The search runs over states (lane, direction). A forward
 * state leads to the successors of its lane; a backward state leads to the predecessors of its lane, because travelling
 * backward down a chain goes from the successor to the predecessor. Pure: no React and no three.js.
 */

/** A start on a lane, in base-domain metres along the lane. */
export interface FreeStart {
  readonly laneId: string;
  readonly s: number;
}

/** A goal on a lane, in base-domain metres along the lane. */
export interface FreeGoal {
  readonly laneId: string;
  readonly s: number;
}

/** The shortest free route: the lanes in travel order, the direction on each (true forward), and its length in metres. */
export interface FreeRoute {
  readonly laneIds: string[];
  readonly forwards: boolean[];
  readonly metres: number;
}

const predecessorCache = new WeakMap<LaneGraph, Map<string, string[]>>();

/** The lanes whose successor list names each lane. Built once per graph. */
function predecessorsOf(graph: LaneGraph): Map<string, string[]> {
  const cached = predecessorCache.get(graph);
  if (cached) return cached;
  const map = new Map<string, string[]>();
  for (const lane of graph.lanes) {
    for (const next of lane.successorIds) {
      const list = map.get(next);
      if (list) list.push(lane.id);
      else map.set(next, [lane.id]);
    }
  }
  predecessorCache.set(graph, map);
  return map;
}

/** A minimal binary heap of (distance, key). Ties are broken by key, so the search is deterministic. */
class StateHeap {
  private readonly items: Array<[number, string]> = [];

  get size(): number {
    return this.items.length;
  }

  push(distance: number, key: string): void {
    this.items.push([distance, key]);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): [number, string] | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (top === undefined || last === undefined) return top;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.items.length && this.before(l, m)) m = l;
        if (r < this.items.length && this.before(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private before(a: number, b: number): boolean {
    const x = this.items[a];
    const y = this.items[b];
    if (!x || !y) return false;
    return x[0] !== y[0] ? x[0] < y[0] : x[1] < y[1];
  }

  private swap(a: number, b: number): void {
    const x = this.items[a];
    const y = this.items[b];
    if (!x || !y) return;
    this.items[a] = y;
    this.items[b] = x;
  }
}

interface State {
  readonly laneId: string;
  readonly forward: boolean;
}

const keyOf = (laneId: string, forward: boolean): string => `${forward ? '+' : '-'}${laneId}`;

/**
 * The shortest route by metres from a start to a goal, in either direction on every lane. Null when no route exists.
 * `metres` is the driving distance from the start point to the goal point. A goal on the start lane is reached directly
 * in the direction that points at it; a goal behind the start is reached the other way round.
 */
export function shortestFreeRoute(graph: LaneGraph, start: FreeStart, goal: FreeGoal): FreeRoute | null {
  const startLane = graph.byId.get(start.laneId);
  const goalLane = graph.byId.get(goal.laneId);
  if (!startLane || !goalLane) return null;
  const preds = predecessorsOf(graph);
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const states = new Map<string, State>();
  const heap = new StateHeap();

  // Distance is metres driven up to the exit of the state's lane.
  const seed = (laneId: string, forward: boolean, metres: number): void => {
    const key = keyOf(laneId, forward);
    if (dist.has(key) && (dist.get(key) ?? Infinity) <= metres) return;
    dist.set(key, metres);
    prev.set(key, null);
    states.set(key, { laneId, forward });
    heap.push(metres, key);
  };
  seed(start.laneId, true, startLane.lengthMeters - start.s);
  seed(start.laneId, false, start.s);

  while (heap.size > 0) {
    const top = heap.pop();
    if (top === undefined) break;
    const [distance, key] = top;
    if (distance > (dist.get(key) ?? Infinity)) continue;
    const state = states.get(key);
    if (!state) continue;
    const lane = graph.byId.get(state.laneId);
    if (!lane) continue;
    const next = state.forward ? lane.successorIds : preds.get(state.laneId) ?? [];
    for (const nextId of next) {
      const nextLane = graph.byId.get(nextId);
      if (!nextLane) continue;
      const nextKey = keyOf(nextId, state.forward);
      const candidate = distance + nextLane.lengthMeters;
      if (candidate >= (dist.get(nextKey) ?? Infinity)) continue;
      dist.set(nextKey, candidate);
      prev.set(nextKey, key);
      states.set(nextKey, { laneId: nextId, forward: state.forward });
      heap.push(candidate, nextKey);
    }
  }

  // The goal is reached on the goal lane in either direction. Its metres run from the state's exit back to the goal point.
  let bestKey: string | null = null;
  let bestMetres = Number.POSITIVE_INFINITY;
  for (const forward of [true, false]) {
    const key = keyOf(goal.laneId, forward);
    const reached = dist.get(key);
    if (reached === undefined) continue;
    const metres = reached - (forward ? goalLane.lengthMeters - goal.s : goal.s);
    if (metres >= 0 && metres < bestMetres) {
      bestMetres = metres;
      bestKey = key;
    }
  }
  if (bestKey === null) return null;

  const laneIds: string[] = [];
  const forwards: boolean[] = [];
  for (let key: string | null | undefined = bestKey; key !== null && key !== undefined; key = prev.get(key)) {
    const state = states.get(key);
    if (!state) break;
    laneIds.push(state.laneId);
    forwards.push(state.forward);
  }
  laneIds.reverse();
  forwards.reverse();
  return { laneIds, forwards, metres: bestMetres };
}
