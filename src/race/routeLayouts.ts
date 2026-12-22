import { WORLD_WRAP_CONFIG } from '../config/worldWrapConfig';
import type { RaceEventDefinition, RouteAnchor } from './raceTypes';

/*
 * Route layouts for career races and the free-roam races. A layout is only the path: its type, anchors, lap count, and
 * the streets the route passes between anchors. Each race adds its own name, opponents, reward, and marker. Every
 * layout is a different path through the city: the streets are unique across all races (raceRouteDiversity.test.ts
 * and raceRouteLength.test.ts check that).
 *
 * Lane ids follow the city lattice (src/world/city/cityLayout.ts): H-i-j runs east from node (i, j), V-i-j runs north
 * from node (i, j). `:F:0` is the forward lane, `:R:0` the reverse lane. Nodes wrap on both axes over the loop's range
 * (WORLD_WRAP_CONFIG: firstNodeIndex to firstNodeIndex + periodNodes - 1, -6..23 at the 6 km growth), the same way as the
 * loop world.
 *
 * Every layout is written as a move string from a start node: E, W, N, S, one per street. Each street gets a via anchor
 * (legVia), so the route drives exactly those streets in that order. A sprint is one run of 27 to 45 streets, about
 * 5.5 to 9 km. A circuit is one lap of 14 to 22 streets (an even number, since a closed loop on the grid has an even
 * count), run twice: 5.5 to 9 km in all. Checkpoints sit on the listed street indices.
 */

export type RouteLayout = Pick<RaceEventDefinition, 'type' | 'start' | 'checkpoints' | 'finish' | 'laps' | 'timeLimitSeconds'> &
  Partial<Pick<RaceEventDefinition, 'legVia'>>;

function anchor(id: string, label: string, laneId: string, s: number): RouteAnchor {
  return { id, label, laneId, s };
}

type Node = readonly [number, number];

/** Wraps a node index into the loop city's range, from the config (so the seam moves with the period). */
function wrapNode(n: number): number {
  const low = WORLD_WRAP_CONFIG.firstNodeIndex;
  const period = WORLD_WRAP_CONFIG.periodNodes;
  return (((n - low) % period) + period) % period + low;
}

/** The lane each move drives on, in order. */
function streetLanes(start: Node, moves: string): string[] {
  const lanes: string[] = [];
  let [i, j] = start;
  for (const move of moves) {
    if (move === 'E') {
      lanes.push(`H-${wrapNode(i)}-${wrapNode(j)}:F:0`);
      i += 1;
    } else if (move === 'W') {
      i -= 1;
      lanes.push(`H-${wrapNode(i)}-${wrapNode(j)}:R:0`);
    } else if (move === 'N') {
      lanes.push(`V-${wrapNode(i)}-${wrapNode(j)}:F:0`);
      j += 1;
    } else if (move === 'S') {
      j -= 1;
      lanes.push(`V-${wrapNode(i)}-${wrapNode(j)}:R:0`);
    } else {
      throw new Error(`Unknown move "${move}" in route layout.`);
    }
  }
  return lanes;
}

/** Street indices (into the moves) of the waypoints, in order. A circuit's last waypoint is the closing line. */
function viaFor(lanes: string[], waypointIndices: number[], prefix: string): RouteAnchor[][] {
  const legs: RouteAnchor[][] = [];
  for (let k = 0; k + 1 < waypointIndices.length; k += 1) {
    const from = waypointIndices[k] ?? 0;
    const to = waypointIndices[k + 1] ?? lanes.length;
    const via: RouteAnchor[] = [];
    for (let s = from + 1; s < to; s += 1) {
      const lane = lanes[s];
      if (lane) via.push(anchor(`${prefix}-${s}`, `Street ${s + 1}`, lane, 90));
    }
    legs.push(via);
  }
  return legs;
}

/** A sprint from a node along the move string. Checkpoints are street indices; the finish is the last street. */
export function sprintFromMoves(from: Node, moves: string, checkpointStreets: readonly number[]): RouteLayout {
  const lanes = streetLanes(from, moves);
  const last = lanes.length - 1;
  const first = lanes[0] ?? '';
  const checkpoints = checkpointStreets.map((index, k) =>
    anchor(`cp-${k + 1}`, `Checkpoint ${k + 1}`, lanes[index] ?? first, 90),
  );
  const waypoints = [0, ...checkpointStreets, last];
  return {
    type: 'sprint',
    start: anchor('start', 'Start', first, 65),
    checkpoints,
    finish: anchor('finish', 'Finish', lanes[last] ?? first, 90),
    laps: 1,
    timeLimitSeconds: null,
    legVia: viaFor(lanes, waypoints, 'via'),
  };
}

/**
 * A circuit from a node along the move string, closing back on its start. The start/finish line sits on the first
 * street at s 65. Checkpoints are street indices. The moves must return to the start node.
 */
export function circuitFromMoves(from: Node, moves: string, checkpointA: number, checkpointB: number): RouteLayout {
  const lanes = streetLanes(from, moves);
  const line = anchor('start-finish', 'Start / Finish', lanes[0] ?? '', 65);
  return {
    type: 'circuit',
    start: line,
    checkpoints: [
      anchor('cp-a', 'Checkpoint A', lanes[checkpointA] ?? '', 100),
      anchor('cp-b', 'Checkpoint B', lanes[checkpointB] ?? '', 100),
    ],
    finish: line,
    laps: 2,
    timeLimitSeconds: null,
    legVia: viaFor(lanes, [0, checkpointA, checkpointB, lanes.length], 'via'),
  };
}

/** Harbour Warm-Up (Division 1). Finish reputation, and the warm-up objective. 28 streets, about 5.5 km in all. */
export const LAYOUT_WARMUP: RouteLayout = sprintFromMoves([21, -2], 'NENEEESSSSESSSSWWWWNEESSEENE', [13]);

/** Block Laps (Division 1): two laps of a residential block. 16 streets, 3.15 km a lap. */
export const LAYOUT_BLOCK_WEST: RouteLayout = circuitFromMoves([-6, 19], 'EENESSWWNNWNWSES', 5, 11);

/** Checkpoint Run (Division 1): two checkpoints, timed. 30 streets, 5.93 km in all. */
export const LAYOUT_CHECKPOINT_WEST: RouteLayout = sprintFromMoves([20, -3], 'SWWWSEENNENEESSSSEESENEEEEEEEE', [10, 20]);

/** Clock Run (Division 1): a countryside run, driven alone. 35 streets, 6.90 km in all. */
export const LAYOUT_CLOCK_COUNTRY: RouteLayout = sprintFromMoves([16, 16], 'SSSSEENEESWSSEEENESSESWWWWSWWNNENWW', []);

/** Mara Quill's run (Division 1). 29 streets, 5.71 km in all. */
export const LAYOUT_MARA: RouteLayout = sprintFromMoves([-1, 20], 'ESWWNENNNWNNENENNNEESEEENWWSS', [14]);

/** Teo Varga's circuit (Division 1): two laps. 16 streets, 3.17 km a lap. */
export const LAYOUT_TEO_COMMERCIAL: RouteLayout = circuitFromMoves([21, 0], 'NNWSSSWWSSENENEN', 5, 11);

/** Quay Run (Division 1): one run along the harbour quay. 30 streets, about 5.9 km in all. */
export const LAYOUT_QUAY_RUN: RouteLayout = sprintFromMoves([21, 18], 'ESSESSSEEESWWSSSESESWSSSENNNEN', [15]);

/** Market Street Run (open race, Division 1). 29 streets, about 5.7 km in all. */
export const LAYOUT_OPEN_MARKET: RouteLayout = sprintFromMoves([21, 22], 'ESENNNNEEEENWNWWWNWNENNESSEEE', [14]);

/** Westgate Laps (open race, Division 1): two laps. 22 streets, 4.36 km a lap. */
export const LAYOUT_OPEN_WESTGATE: RouteLayout = circuitFromMoves([20, 9], 'NNWWWSWWWSESESEESENNNE', 7, 15);

/** Downtown Dash (open race, Division 1). 31 streets, 6.09 km in all. */
export const LAYOUT_OPEN_DOWNTOWN: RouteLayout = sprintFromMoves([-3, 22], 'NNNENENWNENWSWNNEESENENNWNENNNN', [16]);

/** Warehouse Circuit (Division 2): two laps, traffic on the road. 22 streets a lap, on the mountain rows either side of the tunnel, never over it. */
export const LAYOUT_WAREHOUSE: RouteLayout = circuitFromMoves([6, 5], 'WNNEENESEEEEESSWWWWWWW', 6, 12);

/** Seam Run (Division 2): one run, traffic on the road. 29 streets, 5.74 km in all. */
export const LAYOUT_SEAM_RIDGE: RouteLayout = sprintFromMoves([6, 1], 'NWSEEEEEEESEESENEESENEEEENWWW', [14]);

/** Tight Corners (Division 2): two checkpoints, timed, traffic on the road. 31 streets, 6.11 km in all. */
export const LAYOUT_TIGHT_CORNERS: RouteLayout = sprintFromMoves([6, -1], 'NWNWWNEENEEEEEEEEESESWSENESSSEE', [10, 21]);

/** Ridge Circuit (Division 2): two laps, traffic on the road. 20 streets a lap, on the hillside south of the tunnel. */
export const LAYOUT_RIDGE_CIRCUIT: RouteLayout = circuitFromMoves([7, 4], 'EEEESSSSWNNWSSWNNWNN', 6, 13);

/** Juno Ashdown's run (Division 2). 37 streets, 7.33 km in all. */
export const LAYOUT_JUNO_HIGHWAY: RouteLayout = sprintFromMoves([6, 3], 'NWWWNEESSWWWWSEENNWSSSSSENEESEEEEEEEE', [18]);

/** Kai Mensah's circuit (Division 2): two laps. 16 streets, 3.18 km a lap. */
export const LAYOUT_KAI_DOWNTOWN: RouteLayout = circuitFromMoves([15, 15], 'SEEENNNNWNWSSWSS', 5, 11);

/** Ren Adair's circuit (Division 2): two laps, traffic on the road. 22 streets, 4.35 km a lap. */
export const LAYOUT_REN_TOWER: RouteLayout = circuitFromMoves([6, -3], 'EEEEEESESWWWWWWWNWNNES', 7, 15);

/** Hillside Climb (open race, Division 2). 36 streets, 7.11 km in all. */
export const LAYOUT_OPEN_HILL: RouteLayout = sprintFromMoves([6, 7], 'NWNENENWSWWWSEENNNNEEESEENESSSSWWWWW', [18]);

/** Syndicate Laps (open race, Division 2): two laps, traffic on the road. 22 streets, 4.38 km a lap. */
export const LAYOUT_OPEN_SYNDICATE: RouteLayout = circuitFromMoves([0, 4], 'EENWWWSENNNWWWSSESSEEN', 7, 15);

/** Ridge Dash (open race, Division 2), traffic on the road. 31 streets, 6.11 km in all. */
export const LAYOUT_OPEN_RIDGE_DASH: RouteLayout = sprintFromMoves([20, 11], 'EENNNWNNWNNENWNWSWSESSWWWWWNENW', [16]);

/**
 * Highway Run (Division 3): one run along the highway row, across the seam, traffic on the road. Three checkpoints: the
 * toll gate (street 2, H-14-15, where roadsideLayout.ts draws the gate), then streets 12 and 25. Street indices count
 * streets only, not junction lanes. 37 streets, 7.33 km in all.
 */
export const LAYOUT_HIGHWAY_RUN: RouteLayout = sprintFromMoves([12, 15], 'EEEEEEESENEESEEENWNEEESEEEEEEEEEEEEES', [2, 12, 25]);

/** Column Four Dash (Division 3): one checkpoint, timed, traffic on the road. 28 streets, 5.57 km in all. */
export const LAYOUT_COLUMN_DASH: RouteLayout = sprintFromMoves([4, -3], 'NNNNNNNNNNNNNNNWNNNNWSSEENNN', [14]);

/** Overpass Run (Division 3): two checkpoints. 29 streets, about 5.7 km in all. */
export const LAYOUT_OVERPASS_RUN: RouteLayout = sprintFromMoves([1, 14], 'WWWWWWSSSENESWSSSEENEESWNNEEN', [9, 19]);

/** Pond Laps (Division 3): two laps by the pond. 18 streets, 3.55 km a lap. */
export const LAYOUT_POND_LAPS: RouteLayout = circuitFromMoves([15, 23], 'ESEENENENWSWWSWNWS', 6, 12);

/** Barn Run (Division 3): two checkpoints, past the barns. 29 streets, 5.69 km in all. */
export const LAYOUT_BARN_RUN: RouteLayout = sprintFromMoves([16, -2], 'SWWNESSWSWSESESESWSEEENEENNNE', [10, 19]);

/** Long Haul (Division 3): one long run. 40 streets, 7.88 km in all. */
export const LAYOUT_LONG_HAUL: RouteLayout = sprintFromMoves([-2, 17], 'NEENEEEEENNESESSWSWWWNEENEEEEENNEENEEESW', [20]);

/** Service Road Run (Division 3): one run beside the highway. 28 streets, 5.54 km in all. */
export const LAYOUT_SERVICE_ROAD: RouteLayout = sprintFromMoves([22, 6], 'WSSSENNNESSWWWWWWSESENWNNNWW', [14]);

/** Farm Road Run (open race, Division 3). 29 streets, about 5.7 km in all. */
export const LAYOUT_OPEN_FARM: RouteLayout = sprintFromMoves([1, 22], 'EEEEESENWNEEESWWNNWNWNWWNWSWS', [14]);

/** Country Laps (open race, Division 3): two laps. 16 streets, 3.18 km a lap. */
export const LAYOUT_OPEN_COUNTRY_LAPS: RouteLayout = circuitFromMoves([3, 22], 'NWNNWWWSSEEESSEN', 5, 11);

/** Long Road (open race, Division 3): one long run. 44 streets, 8.74 km in all. */
export const LAYOUT_OPEN_LONG_ROAD: RouteLayout = sprintFromMoves([23, 10], 'EEEEEENNNNNNNWSSSSSSEEENWNNNNEENESEESSEEENNW', [22]);

/** Eastside Sprint (free roam): two checkpoints. 30 streets, about 5.9 km in all. */
export const LAYOUT_SPRINT_EASTSIDE: RouteLayout = sprintFromMoves([10, 9], 'NEEEENNNESESSSWNNNWWWWWSEENNNE', [10, 21]);

/** Block Circuit (free roam): two laps. 16 streets, 3.15 km a lap. */
export const LAYOUT_CIRCUIT_BLOCK: RouteLayout = circuitFromMoves([-1, 2], 'WNWSWWSENNENEESS', 5, 11);

/** Seam Sprint (free roam, loop world): one checkpoint, across the seam. 35 streets, 6.93 km in all. */
export const LAYOUT_SEAM_SPRINT: RouteLayout = sprintFromMoves([20, 5], 'EEEENEEEESENEEEENNWWWSEENNNENEEENEE', [18]);

/** The marker for a race: a roadside beacon on the start line, on the verge, like the other races. */
export function routeMarker(layout: RouteLayout): { laneId: string; s: number; sideOffsetMeters: number } {
  return { laneId: layout.start.laneId, s: layout.start.s, sideOffsetMeters: -11.5 };
}
