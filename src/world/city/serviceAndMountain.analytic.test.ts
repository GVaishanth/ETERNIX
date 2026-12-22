/*
 * Analytic checks on two places the car has been reported to misbehave:
 *
 *  1. The service road (S-service) and the stub that joins it to the highway. The car is placed on it, driven along it,
 *     and driven from it onto the highway and back. A recovery (a snap to the nearest lane) or a height change is a failure.
 *  2. The mountain road above the tunnel. The tunnel is the highway row (row 6, x from node 6 to node 12). The road on the
 *     mountain above it is the row-5 street. This checks that no road sits over the bore in plan, that the mountain road
 *     keeps its own height along the whole tunnel span, and that a car on it does not drop to the tunnel floor.
 *
 * Every check is on numbers from the geometry, not on a screenshot. Driving is pure pursuit along a lane route, so it
 * tests the heights, the boundary, and the recovery, not the steering model.
 */
import { describe, expect, it } from 'vitest';
import { VEHICLE_CONFIG } from '../../config/vehicleConfig';
import { FIXED_STEP_SECONDS } from '../../config/simulationConfig';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS, NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import { GameSimulation } from '../../engine/gameSimulation';
import type { InputState, Vec3 } from '../../core/types';
import type { LaneGraph, LanePath } from '../../traffic/laneGraph';
import { roadElevationFor, type RoadElevation } from '../roadElevation';
import { signedDistance, type RoadBoundary } from '../../simulation/roadBoundary';
import { getWorldDefinition } from '../worlds';
import { CITY_HIGHWAY_ROW, RAMP_BULGE_METERS, TUNNEL_CREST_METERS, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeHeightMeters, nodeX, nodeZ, serviceRoadZ, SERVICE_WEST_NODE, SERVICE_EAST_NODE } from './cityLayout';
import { buildLoopCityNetwork } from './cityNetwork';
import { hillsideGroundFor } from '../hillsideGround';
import { TUNNEL_BORE_RADIUS_METERS } from './tunnelBore';

/** Clearance allowed on the boundary test, metres. A point on the edge is inside. */
const EDGE_TOL = 0.05;
/** Height tolerance for a car on a road, metres. */
const HEIGHT_TOL = 0.2;
const LOOK_METERS = 10;
const TARGET_MPS = 8;

interface City {
  boundary: RoadBoundary;
  graph: LaneGraph;
  elevation: RoadElevation;
}

function loadWorld(id: 'loop' | 'city'): City {
  const w = getWorldDefinition(id);
  if (!w.network || !w.boundary || !w.lanes) throw new Error(`${id} world has no network, boundary, or lanes`);
  return { boundary: w.boundary, graph: w.lanes, elevation: roadElevationFor(w.lanes) };
}

function simFor(city: City): GameSimulation {
  // As in the game (App.tsx): the boundary, the recovery lanes, and the road heights.
  return new GameSimulation(VEHICLE_CONFIG, { boundary: city.boundary, recoveryLanes: city.graph.lanes, elevation: city.elevation });
}

function insideDrivable(city: City, x: number, y: number, z: number): boolean {
  return signedDistance(city.boundary, x, z, y).distance <= EDGE_TOL;
}

/** Breadth-first search over successor lanes from `startId` to the first lane that satisfies `isTarget`. */
function routeTo(graph: LaneGraph, startId: string, isTarget: (lane: LanePath) => boolean, maxLanes = 4000): LanePath[] | null {
  const start = graph.byId.get(startId);
  if (!start) return null;
  const prev = new Map<string, string | null>([[startId, null]]);
  const queue: string[] = [startId];
  let found: string | null = null;
  for (let head = 0; head < queue.length && head < maxLanes; head += 1) {
    const id = queue[head]!;
    const lane = graph.byId.get(id);
    if (!lane) continue;
    if (isTarget(lane)) {
      found = id;
      break;
    }
    for (const next of lane.successorIds) {
      if (prev.has(next)) continue;
      prev.set(next, id);
      queue.push(next);
    }
  }
  if (!found) return null;
  const ids: string[] = [];
  for (let id: string | null = found; id !== null; id = prev.get(id) ?? null) ids.unshift(id);
  return ids.map((id) => graph.byId.get(id)!);
}

/** Joins the lanes' centrelines into one polyline (duplicate joints dropped). */
function polylineOf(lanes: readonly LanePath[]): Vec3[] {
  const pts: Vec3[] = [];
  for (const lane of lanes) {
    for (const p of lane.points) {
      const last = pts[pts.length - 1];
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 1e-6) continue;
      pts.push(p);
    }
  }
  return pts;
}

interface DriveReport {
  reachedEnd: boolean;
  steps: number;
  outsideSteps: number;
  maxHeightError: number;
  maxLateral: number;
  recoveries: number;
  finalPosition: Vec3;
}

/** Drives the car along a polyline (pure pursuit) and records boundary, height, and recovery. */
function driveAlong(city: City, sim: GameSimulation, path: readonly Vec3[], maxSteps: number, onStep?: (sim: GameSimulation) => void): DriveReport {
  const report: DriveReport = { reachedEnd: false, steps: 0, outsideSteps: 0, maxHeightError: 0, maxLateral: 0, recoveries: 0, finalPosition: sim.state.position };
  const recoveriesAtStart = sim.recoveryCount;
  let idx = 0;
  for (let step = 0; step < maxSteps; step += 1) {
    const st = sim.state;
    let best = idx;
    let bestD = Infinity;
    for (let k = idx; k < Math.min(path.length, idx + 80); k += 1) {
      const p = path[k]!;
      const d = Math.hypot(p.x - st.position.x, p.z - st.position.z);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    idx = best;
    if (idx >= path.length - 2) {
      report.reachedEnd = true;
      break;
    }
    let k = idx;
    let acc = 0;
    while (k < path.length - 1 && acc < LOOK_METERS) {
      acc += Math.hypot(path[k + 1]!.x - path[k]!.x, path[k + 1]!.z - path[k]!.z);
      k += 1;
    }
    const target = path[k]!;
    const desired = Math.atan2(target.x - st.position.x, target.z - st.position.z);
    const error = Math.atan2(Math.sin(desired - st.yaw), Math.cos(desired - st.yaw));
    const input: InputState = {
      steer: Math.max(-1, Math.min(1, error * 2)),
      throttle: st.speed < TARGET_MPS ? 0.5 : 0,
      brake: st.speed > TARGET_MPS + 2 ? 0.3 : 0,
      handbrake: 0,
    };
    sim.update(FIXED_STEP_SECONDS, input);
    report.steps += 1;
    const p = sim.state.position;
    // Lateral distance to the polyline, from the nearest point near the progress index.
    let lateral = Infinity;
    for (let q = Math.max(0, idx - 5); q < Math.min(path.length, idx + 80); q += 1) {
      const pq = path[q]!;
      lateral = Math.min(lateral, Math.hypot(pq.x - p.x, pq.z - p.z));
    }
    report.maxLateral = Math.max(report.maxLateral, lateral);
    report.maxHeightError = Math.max(report.maxHeightError, Math.abs(p.y - path[idx]!.y));
    onStep?.(sim);
    if (!insideDrivable(city, p.x, p.y, p.z)) report.outsideSteps += 1;
    report.finalPosition = p;
  }
  report.recoveries = sim.recoveryCount - recoveriesAtStart;
  return report;
}

describe('service road: placement, stub, and drives', () => {
  const city = loadWorld('loop');
  const z = serviceRoadZ();
  const xWest = nodeX(SERVICE_WEST_NODE);
  const xEast = nodeX(SERVICE_EAST_NODE);

  it('the service road centreline is inside its drivable strip: edges are at its city half-width', () => {
    const half = NETWORK_BOUNDARY_HALF_WIDTH_METERS;
    for (const x of [1650, 1700, 1750]) {
      expect(insideDrivable(city, x, 0, z), `centre x ${x}`).toBe(true);
      expect(insideDrivable(city, x, 0, z + half - 0.1), `north edge x ${x}`).toBe(true);
      expect(insideDrivable(city, x, 0, z - half + 0.1), `south edge x ${x}`).toBe(true);
      expect(insideDrivable(city, x, 0, z + half + 0.3), `past north edge x ${x}`).toBe(false);
      expect(insideDrivable(city, x, 0, z - half - 0.3), `past south edge x ${x}`).toBe(false);
    }
  });

  it('the stub from the service road to the highway is continuous: no gap between the two surfaces', () => {
    const highwaySouthEdge = nodeZ(CITY_HIGHWAY_ROW + 9) - HIGHWAY_BOUNDARY_HALF_WIDTH_METERS;
    for (const x of [xWest, xEast]) {
      const gaps: number[] = [];
      for (let zz = z; zz <= highwaySouthEdge + 0.5; zz += 0.5) {
        if (!insideDrivable(city, x, 0, zz)) gaps.push(zz);
      }
      expect(gaps, `gaps on the stub at x ${x}`).toEqual([]);
    }
  });

  it('the highway boundary starts at the stub line: a point just south of its edge is outside, just north is inside', () => {
    const edge = nodeZ(CITY_HIGHWAY_ROW + 9) - HIGHWAY_BOUNDARY_HALF_WIDTH_METERS;
    expect(insideDrivable(city, 1650, 0, edge + 0.3)).toBe(true);
    expect(insideDrivable(city, 1650, 0, edge - 0.3)).toBe(false);
  });

  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    it(`placed on the service road at (1650, 2570), yaw ${yaw.toFixed(2)}: it stays put for 5 s with no recovery`, () => {
      const sim = simFor(city);
      sim.placeVehicle({ x: 1650, y: 0, z: 2570 }, yaw);
      const start = { ...sim.state.position };
      for (let step = 0; step < 300; step += 1) sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
      expect(sim.recoveryCount, 'recoveries').toBe(0);
      expect(Math.abs(sim.state.position.z - start.z), 'z drift').toBeLessThan(0.05);
      expect(Math.abs(sim.state.position.y), 'height').toBeLessThan(HEIGHT_TOL);
    });
  }

  it('drives east along the service road, end to end, with no recovery and a height of zero', () => {
    const lane = city.graph.byId.get('S-service:F:0');
    expect(lane, 'S-service:F:0 exists').toBeDefined();
    const path = polylineOf([lane!]);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    const r = driveAlong(city, sim, path, 4000);
    expect(r.reachedEnd, 'reached the far end').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(r.outsideSteps, 'steps outside the drivable strip').toBe(0);
    expect(r.maxHeightError, 'height error').toBeLessThan(HEIGHT_TOL);
  });

  it('drives from the highway (H-9-15, eastbound) onto the service road, with no recovery', () => {
    const route = routeTo(city.graph, 'H-9-15:F:0', (lane) => lane.ownerId === 'S-service');
    expect(route, 'a route from the highway to the service road').not.toBeNull();
    const path = polylineOf(route!);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    const r = driveAlong(city, sim, path, 8000);
    expect(r.reachedEnd, 'reached the service road').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(r.outsideSteps, 'steps outside the drivable strip').toBe(0);
    expect(r.maxHeightError, 'height error').toBeLessThan(HEIGHT_TOL);
  });

  it('drives from the service road back onto the highway, with no recovery', () => {
    const route = routeTo(city.graph, 'S-service:F:0', (lane) => lane.ownerId === 'H-10-15' || lane.ownerId === 'H-11-15');
    expect(route, 'a route from the service road to the highway').not.toBeNull();
    const path = polylineOf(route!);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    const r = driveAlong(city, sim, path, 8000);
    expect(r.reachedEnd, 'reached the highway').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(r.outsideSteps, 'steps outside the drivable strip').toBe(0);
    expect(r.maxHeightError, 'height error').toBeLessThan(HEIGHT_TOL);
  });
});

describe('mountain road above the tunnel', () => {
  const city = loadWorld('loop');
  const zc = nodeZ(CITY_HIGHWAY_ROW);
  const x0 = nodeX(TUNNEL_FIRST_NODE);
  const x1 = nodeX(TUNNEL_LAST_NODE);
  /** Lanes of the tunnel road itself: the highway row between the portals, and its junction pads. */
  const isTunnelOwner = (ownerId: string): boolean => /^(H-\d+-6|J-\d+-6(-H)?)$/.test(ownerId);

  /** The mountain road over the tunnel: the deck (H-i-6-M), its pads (J-i-6-M), and the north-south streets at its nodes. */
  const isDeckOwner = (ownerId: string): boolean => /^(H-(7|8|9|10)-6-M|J-(7|8|9|10|11)-6-M|V-(7|8|9|10|11)-(5|6))$/.test(ownerId);
  const R = TUNNEL_BORE_RADIUS_METERS;
  /** The bore's arch: the height of its crown at a distance `dz` from the tunnel line, metres. */
  const archTop = (dz: number): number => Math.sqrt(Math.max(0, R * R - dz * dz));
  const inBoreSpan = (p: Vec3): boolean => p.x > x0 && p.x < x1 && Math.abs(p.z - zc) < R;

  it('over the bore in plan, only the tunnel road and the mountain road are built, and the mountain road clears the arch', () => {
    const over = city.graph.lanes.filter((lane) => !isTunnelOwner(lane.ownerId) && lane.points.some((p) => inBoreSpan(p) && p.y > 1));
    expect(over.filter((lane) => !isDeckOwner(lane.ownerId)).map((lane) => lane.id), 'lanes over the bore that are not the mountain road').toEqual([]);
    // Every point of the mountain road inside the bore's footprint is above the arch at its own offset: no road is in the bore.
    for (const lane of over) {
      for (const p of lane.points) {
        if (!inBoreSpan(p)) continue;
        expect(p.y, `${lane.id} at x=${p.x.toFixed(1)} z=${p.z.toFixed(1)}`).toBeGreaterThanOrEqual(archTop(Math.abs(p.z - zc)) + 1 - 1e-6);
      }
    }
  });

  /** The row-5 street lanes: the mountain road that runs above the tunnel. */
  const row5Lanes = city.graph.lanes.filter((lane) => lane.kind !== 'connector' && new RegExp(`^H-\\d+-${CITY_HIGHWAY_ROW - 1}$`).test(lane.ownerId));

  it('the mountain road above the tunnel is the row-5 street, and it climbs to a plateau above the tunnel crown', () => {
    expect(row5Lanes.length, 'row-5 highway lanes').toBeGreaterThan(0);
    const plateau = row5Lanes.flatMap((lane) => lane.points).filter((p) => p.x >= 1200 && p.x <= 1600);
    expect(plateau.length, 'row-5 lanes across the middle of the tunnel span').toBeGreaterThan(0);
    const minPlateau = Math.min(...plateau.map((p) => p.y));
    expect(minPlateau).toBeGreaterThan(20);
    // The crown of the tunnel is 27 m; the road is on the mountain flank, not under it.
    expect(Math.max(...plateau.map((p) => p.y))).toBeLessThan(27.5);
  });

  it('the mountain road climbs without jumps across the tunnel span, and the elevation agrees with its lanes', () => {
    const zRoad = nodeZ(CITY_HIGHWAY_ROW - 1);
    let prev: number | null = null;
    for (let x = x0; x <= x1; x += 5) {
      const h: number | undefined = city.elevation.surfaceAt(x, zRoad, Math.PI / 2, prev ?? 0)?.heightMeters;
      expect(h, `height at x ${x}`).toBeDefined();
      if (prev !== null) expect(Math.abs((h ?? NaN) - prev), `height step at x ${x}`).toBeLessThan(0.6);
      prev = h ?? null;
    }
    for (const lane of row5Lanes) {
      for (const p of lane.points) {
        if (p.x < x0 || p.x > x1) continue;
        const h: number | undefined = city.elevation.surfaceAt(p.x, p.z, Math.PI / 2, p.y)?.heightMeters;
        expect(Math.abs((h ?? NaN) - p.y), `elevation vs lane at x ${p.x}`).toBeLessThan(HEIGHT_TOL);
      }
    }
  });

  it('a car placed on the mountain road above the tunnel stays on it for 10 s and does not drop to the floor', () => {
    const zRoad = nodeZ(CITY_HIGHWAY_ROW - 1);
    const y = city.elevation.surfaceAt(1400, zRoad, Math.PI / 2, 23)?.heightMeters ?? NaN;
    expect(y).toBeGreaterThan(20);
    const sim = simFor(city);
    sim.placeVehicle({ x: 1400, y, z: zRoad }, Math.PI / 2);
    for (let step = 0; step < 600; step += 1) sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
    expect(sim.recoveryCount, 'recoveries').toBe(0);
    expect(Math.abs(sim.state.position.y - y), 'height above the tunnel road').toBeLessThan(HEIGHT_TOL);
  });

  it('a car on the tunnel floor directly under the mountain stays on the floor, and is not lifted to the road above', () => {
    const sim = simFor(city);
    sim.placeVehicle({ x: 1400, y: 0, z: zc }, Math.PI / 2);
    for (let step = 0; step < 600; step += 1) sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
    expect(sim.recoveryCount, 'recoveries').toBe(0);
    expect(Math.abs(sim.state.position.y), 'height on the floor').toBeLessThan(HEIGHT_TOL);
  });

  it('a drive along the mountain road, from the tunnel span eastbound, keeps its height and stays on its surface', () => {
    const start = row5Lanes.find((lane) => lane.direction === 'F' && lane.points.some((p) => p.x > x0 && p.x < x1 && p.y > 20));
    expect(start, 'a row-5 lane above the tunnel').toBeDefined();
    const route = routeTo(city.graph, start!.id, (lane) => lane.points.some((p) => p.x > x1 + 40) && row5Lanes.includes(lane));
    const path = polylineOf(route ?? [start!]);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    const r = driveAlong(city, sim, path, 14000);
    expect(r.reachedEnd, 'reached the far end').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(r.outsideSteps, 'steps outside the drivable strip').toBe(0);
    expect(r.maxHeightError, 'height error').toBeLessThan(HEIGHT_TOL);
  });
});

describe('mountain road above the tunnel: the deck, its arms and its drives', () => {
  const city = loadWorld('loop');
  const network = buildLoopCityNetwork();
  const x0 = nodeX(TUNNEL_FIRST_NODE);
  const ROOF_CLEAR_METERS = TUNNEL_BORE_RADIUS_METERS + 3;
  const deckLanes = city.graph.lanes.filter((lane) => /^H-(7|8|9|10)-6-M$/.test(lane.ownerId));
  const row5Lanes = city.graph.lanes.filter((lane) => lane.kind !== 'connector' && /^H-\d+-5$/.test(lane.ownerId));

  /** True when two segments are joined by a connection (in either order). */
  function linked(a: string, b: string): boolean {
    return network.connections.some((c) => (c.a.segmentId === a && c.b.segmentId === b) || (c.a.segmentId === b && c.b.segmentId === a));
  }

  it('the deck is at roof clearance over nodes 7 and 11, and its middle is the crest', () => {
    expect(deckLanes.length, 'deck lanes').toBeGreaterThan(0);
    for (const i of [7, 11]) {
      // The deck streets start at the pads' edges, so the samples near the node are within the pad's half-size.
      const ys = deckLanes.flatMap((lane) => lane.points).filter((p) => Math.abs(p.x - nodeX(i)) < 15).map((p) => p.y);
      expect(ys.length, `deck samples at node ${i}`).toBeGreaterThan(0);
      expect(Math.min(...ys), `deck at node ${i}`).toBeGreaterThanOrEqual(ROOF_CLEAR_METERS - 1e-6);
    }
    expect(nodeHeightMeters(7, CITY_HIGHWAY_ROW)).toBeGreaterThanOrEqual(ROOF_CLEAR_METERS - 1e-6);
    const crest = Math.max(...deckLanes.flatMap((lane) => lane.points).map((p) => p.y));
    expect(crest, 'deck crest').toBeGreaterThanOrEqual(TUNNEL_CREST_METERS - 0.5);
  });

  it('every deck street joins the mountain pads at its two nodes', () => {
    for (const i of [7, 8, 9, 10]) {
      expect(network.segments.find((item) => item.id === `H-${i}-6-M`), `H-${i}-6-M built`).toBeDefined();
      expect(linked(`H-${i}-6-M`, `J-${i}-6-M`), `H-${i}-6-M joins J-${i}-6-M`).toBe(true);
      expect(linked(`H-${i}-6-M`, `J-${i + 1}-6-M`), `H-${i}-6-M joins J-${i + 1}-6-M`).toBe(true);
    }
  });

  it('the mountain road has its intersections: each interior node pad joins the deck and the north and south streets', () => {
    for (const i of [7, 8, 9, 10, 11]) {
      expect(linked(`V-${i}-5`, `J-${i}-6-M`), `V-${i}-5 joins J-${i}-6-M`).toBe(true);
      expect(linked(`V-${i}-6`, `J-${i}-6-M`), `V-${i}-6 joins J-${i}-6-M`).toBe(true);
      expect(linked(`V-${i}-5`, `J-${i}-5`), `V-${i}-5 joins row 5 at ${i}`).toBe(true);
      expect(linked(`V-${i}-6`, `J-${i}-7`), `V-${i}-6 joins row 7 at ${i}`).toBe(true);
    }
  });

  it('the tunnel floor pad is separate from the deck pad at each interior node: the tunnel street joins the floor pad only', () => {
    for (const i of [7, 8, 9, 10, 11]) {
      expect(linked(`H-${i}-6`, `J-${i}-6-H`), `H-${i}-6 joins the floor pad`).toBe(true);
      expect(linked(`H-${i}-6`, `J-${i}-6-M`), `H-${i}-6 does not join the deck pad`).toBe(false);
    }
  });

  it('a car can leave the deck for row 5 and row 7, and reach the deck from them (the routes exist in the lane graph)', () => {
    const start = deckLanes.find((lane) => lane.direction === 'F' && lane.ownerId === 'H-7-6-M');
    expect(start, 'an eastbound deck lane at node 7').toBeDefined();
    const toRow5 = routeTo(city.graph, start!.id, (lane) => /^H-\d+-5$/.test(lane.ownerId) && lane.kind !== 'connector' && lane.points.some((p) => p.x > x0 + 300));
    expect(toRow5, 'deck to row 5').not.toBeNull();
    const toRow7 = routeTo(city.graph, start!.id, (lane) => /^H-\d+-7$/.test(lane.ownerId) && lane.kind !== 'connector' && lane.points.some((p) => p.x > x0 + 300));
    expect(toRow7, 'deck to row 7').not.toBeNull();
    const row5Start = row5Lanes.find((lane) => lane.direction === 'F' && lane.points.some((p) => p.x > x0 && p.x < x0 + 100));
    expect(row5Start, 'a row-5 lane at the west end of the tunnel').toBeDefined();
    const back = routeTo(city.graph, row5Start!.id, (lane) => /^H-(8|9|10)-6-M$/.test(lane.ownerId));
    expect(back, 'row 5 back onto the deck').not.toBeNull();
  });

  it('a car drives the deck from node 7 to node 10 with no recovery, staying at the deck height', () => {
    const start = deckLanes.find((lane) => lane.direction === 'F' && lane.ownerId === 'H-7-6-M')!;
    const route = routeTo(city.graph, start.id, (lane) => lane.ownerId === 'H-10-6-M' && lane.direction === 'F');
    expect(route, 'route along the deck').not.toBeNull();
    const path = polylineOf(route!);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    const r = driveAlong(city, sim, path, 8000);
    expect(r.reachedEnd, 'reached the far end of the deck').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(r.outsideSteps, 'steps outside the drivable strip').toBe(0);
    expect(r.maxHeightError, 'height error on the deck').toBeLessThan(HEIGHT_TOL);
  });

  it('a car drives from the deck down the north ramp to row 5 with no recovery, and its height follows the ramp', () => {
    const start = deckLanes.find((lane) => lane.direction === 'F' && lane.ownerId === 'H-7-6-M')!;
    const route = routeTo(city.graph, start.id, (lane) => /^H-\d+-5$/.test(lane.ownerId) && lane.kind !== 'connector' && lane.points.some((p) => p.x > x0 + 300));
    expect(route, 'route from the deck to row 5').not.toBeNull();
    const path = polylineOf(route!);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    const r = driveAlong(city, sim, path, 8000);
    expect(r.reachedEnd, 'reached row 5').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(r.outsideSteps, 'steps outside the drivable strip').toBe(0);
    expect(r.maxHeightError, 'height error on the ramp and row 5').toBeLessThan(HEIGHT_TOL);
  });

  it('a car drives the tunnel floor end to end, beneath the deck, with no recovery and at floor height', () => {
    const start = city.graph.lanes.find((lane) => lane.direction === 'F' && lane.ownerId === 'H-6-6')!;
    expect(start, 'a tunnel street at the west portal').toBeDefined();
    const route = routeTo(city.graph, start.id, (lane) => lane.ownerId === 'H-11-6' && lane.direction === 'F');
    expect(route, 'route along the tunnel').not.toBeNull();
    const path = polylineOf(route!);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    // The tunnel is 1200 m long: about 150 s at 8 m/s, so 14000 steps.
    const r = driveAlong(city, sim, path, 14000);
    expect(r.reachedEnd, 'reached the east end of the tunnel').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(Math.abs(sim.state.position.y), 'height on the floor').toBeLessThan(HEIGHT_TOL);
    expect(r.maxHeightError, 'height error on the floor').toBeLessThan(HEIGHT_TOL);
  });
});

describe('mountain road above the tunnel: the car body stays level with the road it is on', () => {
  const city = loadWorld('loop');
  /** The largest body pitch while driving; a pitch near 90 degrees is the stacked-road bug (rear and front on different levels). */
  function maxPitchAlong(path: readonly Vec3[], start: Vec3, yaw: number): { maxPitch: number; recoveries: number; reachedEnd: boolean } {
    const sim = simFor(city);
    sim.placeVehicle(start, yaw);
    let maxPitch = 0;
    const r = driveAlong(city, sim, path, 14000, (s) => {
      maxPitch = Math.max(maxPitch, Math.abs(s.getRenderRoadPitch()));
    });
    return { maxPitch, recoveries: r.recoveries, reachedEnd: r.reachedEnd };
  }

  it('driving the tunnel floor under the deck, the body pitch is the road grade (never near 90 degrees)', () => {
    const start = city.graph.lanes.find((lane) => lane.direction === 'F' && lane.ownerId === 'H-6-6')!;
    const route = routeTo(city.graph, start.id, (lane) => lane.ownerId === 'H-11-6' && lane.direction === 'F');
    const path = polylineOf(route!);
    const r = maxPitchAlong(path, path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    expect(r.reachedEnd).toBe(true);
    expect(r.recoveries).toBe(0);
    // The tunnel is flat: the body should not pitch at all beyond the rounding of the wheelbase.
    expect(r.maxPitch, 'pitch on the tunnel floor (rad)').toBeLessThan(0.05);
  });

  it('driving the deck from node 7 to node 10, the body pitch follows the deck grade (no 90 degree jump)', () => {
    const start = city.graph.lanes.find((lane) => lane.direction === 'F' && lane.ownerId === 'H-7-6-M')!;
    const route = routeTo(city.graph, start.id, (lane) => lane.ownerId === 'H-10-6-M' && lane.direction === 'F');
    const path = polylineOf(route!);
    const r = maxPitchAlong(path, path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    expect(r.reachedEnd).toBe(true);
    expect(r.recoveries).toBe(0);
    // The grade limit is 8 percent (about 0.08 rad). Allow the wheelbase rounding on top.
    expect(r.maxPitch, 'pitch on the deck (rad)').toBeLessThan(0.1);
  });

  it('the pitch is taken at the car\'s own height: a car on the floor under the deck reads zero, not the deck', () => {
    const sim = simFor(city);
    sim.placeVehicle({ x: 1400, y: 0, z: 800 }, Math.PI / 2);
    for (let step = 0; step < 60; step += 1) sim.update(FIXED_STEP_SECONDS, { steer: 0, throttle: 0, brake: 0, handbrake: 0 });
    expect(Math.abs(sim.getRenderRoadPitch()), 'pitch on the floor').toBeLessThan(0.01);
  });
});

describe('mountain road above the tunnel: the way down to the plain road', () => {
  const city = loadWorld('loop');
  const start = city.graph.lanes.find((lane) => lane.direction === 'F' && lane.ownerId === 'H-7-6-M')!;

  it('a car on the deck reaches plain ground (height zero) by the north ramp and row 5, with no recovery and a grade under 8 percent', () => {
    const route = routeTo(city.graph, start.id, (lane) => /^H-\d+-5$/.test(lane.ownerId) && lane.kind !== 'connector' && lane.points.every((p) => p.x <= 820 || p.y < 0.5) && lane.points.some((p) => p.x < 820 && p.y < 0.5));
    expect(route, 'deck to plain ground').not.toBeNull();
    const path = polylineOf(route!);
    // The route's grade, along each lane's own sampling, must stay under the 8 percent limit.
    let worst = 0;
    for (const lane of route!) {
      for (let k = 1; k < lane.points.length; k += 1) {
        const run = (lane.s[k] ?? 0) - (lane.s[k - 1] ?? 0);
        if (run > 0) worst = Math.max(worst, Math.abs((lane.points[k]?.y ?? 0) - (lane.points[k - 1]?.y ?? 0)) / run);
      }
    }
    expect(worst, 'steepest grade on the way down').toBeLessThan(0.08);
    const sim = simFor(city);
    sim.placeVehicle(path[0]!, Math.atan2(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    const r = driveAlong(city, sim, path, 14000);
    expect(r.reachedEnd, 'reached plain ground').toBe(true);
    expect(r.recoveries, 'recoveries').toBe(0);
    expect(r.outsideSteps, 'steps outside the drivable strip').toBe(0);
    expect(Math.abs(sim.state.position.y), 'height at the bottom').toBeLessThan(HEIGHT_TOL);
  });
});

describe('the north ramp V-7-5: embankment on the west, terrace on the east', () => {
  const network = buildLoopCityNetwork();
  const ground = hillsideGroundFor(network);
  const ramp = network.segments.find((seg) => seg.id === 'V-7-5')!;
  const points = ramp.centerline!.points;
  const x = nodeX(7);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const zMid = (first.z + last.z) / 2;

  /** Arc length of each centreline point, metres. */
  const along: number[] = [0];
  for (let k = 1; k < points.length; k += 1) {
    const a = points[k - 1]!;
    const b = points[k]!;
    along.push(along[k - 1]! + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const total = along[along.length - 1]!;

  /** Road height at plan point z, on the ramp's own centreline (the nearest point). */
  function roadYAt(z: number): number {
    let best = points[0]!;
    for (const p of points) if (Math.abs(p.z - z) < Math.abs(best.z - z)) best = p;
    return best.y;
  }

  it('the ramp bulges RAMP_BULGE_METERS above the straight rise at mid-span', () => {
    let mid = 0;
    for (let k = 0; k < points.length; k += 1) if (Math.abs(along[k]! - total / 2) < Math.abs(along[mid]! - total / 2)) mid = k;
    const straight = (first.y + last.y) / 2;
    expect(points[mid]!.y - straight, 'bulge above the straight rise').toBeCloseTo(RAMP_BULGE_METERS, 1);
  });

  it('the ramp grade is under 8 percent at every centreline step', () => {
    let worst = 0;
    for (let k = 1; k < points.length; k += 1) {
      const run = along[k]! - along[k - 1]!;
      if (run > 0) worst = Math.max(worst, Math.abs(points[k]!.y - points[k - 1]!.y) / run);
    }
    expect(worst, 'steepest grade on V-7-5').toBeLessThan(0.08);
  });

  it('the west side at mid-span is fill: the shoulder is carved up to the road, and the natural ground 25 m out is well below it', () => {
    const road = roadYAt(zMid);
    expect(Math.abs(ground.heightAt(x - 9, zMid) - (road - 0.1)), 'shoulder on the west').toBeLessThan(0.2);
    expect(road - ground.heightAt(x - 25, zMid), 'natural ground 25 m west, below the road').toBeGreaterThan(2);
  });

  it('the east terrace at mid-span: the ground stands 2 m below the road on the shelf, 13 to 16 m from the centreline', () => {
    const road = roadYAt(zMid);
    for (const d of [14, 15]) {
      expect(Math.abs(ground.heightAt(x + d, zMid) - (road - 2)), `shelf at +${d} m`).toBeLessThan(0.1);
    }
  });

  it('beyond the terrace, the east ground is the mountain again: 25 m east is above the shelf', () => {
    const road = roadYAt(zMid);
    expect(ground.heightAt(x + 25, zMid) - (road - 2), 'mountain 25 m east').toBeGreaterThan(0.5);
  });

  it('the terrace is continuous along the ramp: no step over 0.5 m between samples from 5 to 20 m east', () => {
    let worst = 0;
    for (let z = 630; z <= 770; z += 0.5) {
      for (let d = 5; d <= 20; d += 0.5) {
        const a = ground.heightAt(x + d, z);
        worst = Math.max(worst, Math.abs(ground.heightAt(x + d, z + 0.5) - a), Math.abs(ground.heightAt(x + d + 0.5, z) - a));
      }
    }
    expect(worst, 'largest step between samples').toBeLessThan(0.5);
  });
});
