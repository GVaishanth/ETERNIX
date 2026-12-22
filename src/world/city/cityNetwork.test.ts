import { describe, expect, it } from 'vitest';
import { WORLD_WRAP_CONFIG } from '../../config/worldWrapConfig';
import { buildLaneGraph, laneSample, type LanePath } from '../../traffic/laneGraph';
import { buildRoadBoundary, signedDistance } from '../../simulation/roadBoundary';
import { NETWORK_PROFILE } from '../roadBuilders';
import { NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import type { RoadNetwork } from '../roadTypes';
import { validateRoadNetwork } from '../roadValidation';
import { buildCityNetwork, junctionArms } from './cityNetwork';
import { fieldOrigins } from './farmLayout';
import {
  CITY_CELL_INDEX_MAX,
  CITY_CELL_INDEX_MIN,
  CITY_DIVISION3_HIGHWAY_ROW,
  CITY_HIGHWAY_COLUMN,
  CITY_NODE_INDEX_MAX,
  CITY_NODE_INDEX_MIN,
  CITY_SPAWN,
  DISTRICT_LABELS,
  cellCentre,
  districtOfCell,
  type DistrictId,
  nodeX,
  nodeZ,
  serviceRoadZ,
  TUNNEL_FIRST_NODE,
  TUNNEL_LAST_NODE,
} from './cityLayout';

/** Nodes per side of the populated grid, and the counts that follow from it. */
const NODES_PER_SIDE = CITY_NODE_INDEX_MAX - CITY_NODE_INDEX_MIN + 1;
/** Each interior tunnel node is an underpass with two pads: the tunnel's (at the floor) and the mountain road's (on the deck). */
const UNDERPASS_NODES = TUNNEL_LAST_NODE - TUNNEL_FIRST_NODE - 1;
/** The overpass (Division 3) node is split the same way: the highway's pad and the cross street's pad. */
const SPLIT_NODES = 1 + UNDERPASS_NODES;
/** The mountain road's deck: one street per pair of interior nodes, from the first interior node to the last (H-i-6-M). */
const DECK_STREETS = TUNNEL_LAST_NODE - TUNNEL_FIRST_NODE - 2;
/** Farm fields (farmLayout.ts). Each has no junction at its middle node, three streets not built, and one dirt access road with one connection fewer. */
const FIELD_COUNT = fieldOrigins().length;
/** The service road (cityLayout.ts): two three-arm junctions, two stubs and the road itself, each with two connections. */
const SERVICE_JUNCTIONS = 2;
const SERVICE_STREETS = 3;
const EXPECTED_JUNCTIONS = NODES_PER_SIDE * NODES_PER_SIDE + SPLIT_NODES - FIELD_COUNT + SERVICE_JUNCTIONS;
/** The north-south streets at the two tunnel mouths, on the highway row and the row below it. They are not built. */
const PORTAL_STREETS = 4;
// The launch lips (launchLip.ts): the west lip and its mirror, the east lip. Each is one street, joined at its start only:
// its far end is a terminal, so it has one connection.
const LAUNCH_LIP_STREETS = 2;
const EXPECTED_STREETS = 2 * NODES_PER_SIDE * (NODES_PER_SIDE - 1) - 3 * FIELD_COUNT - PORTAL_STREETS + DECK_STREETS + SERVICE_STREETS + LAUNCH_LIP_STREETS;
const EXPECTED_CONNECTIONS = 2 * EXPECTED_STREETS - FIELD_COUNT - LAUNCH_LIP_STREETS;
/** Lanes on a farm's dead-end spur: four on the access road and twelve connectors at its north junction. */
// A farm's access road is a spur (a dead end): the lane graph builds no lanes on it, so none are exempt from the loop check.
import { validateCityNetwork } from './cityValidation';

/*
 * City road graph (Part 5). Tests A (structure and validation), B (negative cases), C (district connectivity),
 * and D (spawn and drivable boundary). Every number here comes from the layout, not from the built network.
 */

function cloneNetwork(network: RoadNetwork): RoadNetwork {
  return JSON.parse(JSON.stringify(network)) as RoadNetwork;
}

/** District of the populated cell containing (x, z). Cell (i, j) spans x in [(i-2)*200, (i-1)*200). */
function districtOfPoint(x: number, z: number): DistrictId | null {
  const i = Math.floor((x + 400) / 200);
  const j = Math.floor((z + 400) / 200);
  if (i < CITY_CELL_INDEX_MIN || j < CITY_CELL_INDEX_MIN || i > CITY_CELL_INDEX_MAX || j > CITY_CELL_INDEX_MAX) return null;
  return districtOfCell(i, j);
}

describe('city network structure (test A)', () => {
  const network = buildCityNetwork();
  const graph = buildLaneGraph(network);

  it('builds the populated grid: every node is a junction, every street joins two nodes', () => {
    const junctions = network.segments.filter((segment) => segment.kind === 'junction');
    // The fuel forecourt (S-fuel) is a spur with no junction, counted by its own test (fuelForecourt.test.ts), not as a lattice street.
    const streets = network.segments.filter((segment) => segment.kind !== 'junction' && segment.id !== 'S-fuel');
    // periodNodes + 1: the last node is built as well as the first, which it duplicates after wrapping.
    expect(NODES_PER_SIDE).toBe(WORLD_WRAP_CONFIG.periodNodes + 1);
    expect(junctions).toHaveLength(EXPECTED_JUNCTIONS);
    expect(streets).toHaveLength(EXPECTED_STREETS);
    expect(network.connections).toHaveLength(EXPECTED_CONNECTIONS);
  });

  it('is deterministic: two builds are identical', () => {
    expect(buildCityNetwork()).toEqual(network);
  });

  it('has unique segment ids and unique connection ids', () => {
    const segmentIds = network.segments.map((segment) => segment.id);
    const connectionIds = network.connections.map((connection) => connection.id);
    expect(new Set(segmentIds).size).toBe(segmentIds.length);
    expect(new Set(connectionIds).size).toBe(connectionIds.length);
  });

  it('passes both the connection validator and the city validator with no issues', () => {
    const connections = validateRoadNetwork(network);
    expect(connections.valid).toBe(true);
    expect(connections.danglingPorts).toEqual([]);
    const city = validateCityNetwork(network);
    expect(city.issues).toEqual([]);
    expect(city.valid).toBe(true);
    // Every lane is either on the loop (strongly connected) or on a farm's dead-end spur, and nothing else is exempt.
    expect(city.stronglyConnectedLaneCount + city.deadEndLaneCount).toBe(city.laneCount);
    expect(city.deadEndLaneCount).toBe(0);
  });

  it('builds every street lane, and max(entry, exit) connectors per pair of road arms at each junction', () => {
    const connectors = graph.lanes.filter((lane) => lane.kind === 'connector');
    const streetLanes = graph.lanes.filter((lane) => lane.kind === 'segment');
    // A street has one lane per lane it is built with: four on a city street, six on the highway (three per way). A farm
    // access road is a dead-end spur, so it has none.
    const streets = network.segments.filter((segment) => segment.kind !== 'junction' && segment.roadType !== 'spur');
    expect(streetLanes).toHaveLength(streets.reduce((sum, segment) => sum + segment.laneCount, 0));
    expect(streets.some((segment) => segment.laneCount === 6)).toBe(true);
    // Each junction pad pairs every ordered pair of its road arms: max(entry lanes, exit lanes) connectors (laneGraph.ts). An
    // arm onto a dead-end spur gets none. A highway meeting a city street has a merge or split, so its count is not n(n-1) x 2.
    const segmentById = new Map(network.segments.map((segment) => [segment.id, segment] as const));
    let expectedConnectors = 0;
    for (const junction of network.segments) {
      if (junction.kind !== 'junction') continue;
      const armLanes: number[] = [];
      for (const port of junction.ports) {
        const connection = network.connections.find(
          (candidate) =>
            (candidate.a.segmentId === junction.id && candidate.a.portId === port.id) ||
            (candidate.b.segmentId === junction.id && candidate.b.portId === port.id),
        );
        if (!connection) continue;
        const partnerId = connection.a.segmentId === junction.id && connection.a.portId === port.id ? connection.b.segmentId : connection.a.segmentId;
        const partner = segmentById.get(partnerId);
        if (!partner || partner.roadType === 'spur') continue;
        armLanes.push(Math.floor(partner.laneCount / 2));
      }
      for (let a = 0; a < armLanes.length; a += 1) {
        for (let b = 0; b < armLanes.length; b += 1) {
          if (a !== b) expectedConnectors += Math.max(armLanes[a] ?? 0, armLanes[b] ?? 0);
        }
      }
    }
    expect(connectors).toHaveLength(expectedConnectors);
    expect(graph.lanes).toHaveLength(streetLanes.length + expectedConnectors);
  });

  it('gives each junction the arms that exist on the grid (corner 2, edge 3, interior 4)', () => {
    expect(junctionArms(CITY_NODE_INDEX_MIN, CITY_NODE_INDEX_MIN)).toHaveLength(2);
    expect(junctionArms(0, CITY_NODE_INDEX_MIN)).toHaveLength(3);
    expect(junctionArms(0, 0)).toHaveLength(4);
    const corner = network.segments.find((segment) => segment.id === `J-${CITY_NODE_INDEX_MIN}-${CITY_NODE_INDEX_MIN}`);
    expect(corner?.ports.map((port) => port.id).sort()).toEqual(['east', 'north']);
  });

  it('marks the east column of vertical streets as highway and the rest as city streets', () => {
    for (let j = CITY_CELL_INDEX_MIN; j <= CITY_CELL_INDEX_MAX; j += 1) {
      expect(network.segments.find((segment) => segment.id === `V-${CITY_HIGHWAY_COLUMN}-${j}`)?.roadType).toBe('highway');
      expect(network.segments.find((segment) => segment.id === `V-0-${j}`)?.roadType).toBe('city');
    }
  });

  it('gives the spawn a real lane: the eastbound inner right lane of H-1-2', () => {
    const lane = graph.byId.get('H-1-2:F:0');
    expect(lane).toBeDefined();
    const pose = laneSample(lane as LanePath, 90);
    expect(Math.abs(pose.x - CITY_SPAWN.position.x)).toBeLessThan(1);
    expect(Math.abs(pose.z - CITY_SPAWN.position.z)).toBeLessThan(0.01);
  });
});

describe('city validation rejects bad input and names the segments (test B)', () => {
  const base = buildCityNetwork();

  it('reports a duplicate segment id', () => {
    const network = cloneNetwork(base);
    const second = network.segments[1];
    const first = network.segments[0];
    if (!second || !first) throw new Error('fixture');
    second.id = first.id;
    const report = validateCityNetwork(network);
    expect(report.valid).toBe(false);
    expect(report.issues.some((issue) => issue.code === 'duplicate-segment-id' && issue.segmentIds.includes(first.id))).toBe(true);
  });

  it('reports a zero-length street by segment id', () => {
    const network = cloneNetwork(base);
    const street = network.segments.find((segment) => segment.id === 'H-2-3');
    if (!street) throw new Error('fixture');
    street.lengthMeters = 0;
    const report = validateCityNetwork(network);
    expect(report.issues.some((issue) => issue.code === 'zero-length-segment' && issue.segmentIds[0] === 'H-2-3')).toBe(true);
  });

  it('reports an invalid road width', () => {
    const network = cloneNetwork(base);
    const street = network.segments.find((segment) => segment.id === 'V-1-1');
    if (!street) throw new Error('fixture');
    street.roadWidthMeters = 0;
    const report = validateCityNetwork(network);
    expect(report.issues.some((issue) => issue.code === 'invalid-width' && issue.segmentIds[0] === 'V-1-1')).toBe(true);
  });

  it('reports a missing surface', () => {
    const network = cloneNetwork(base);
    const street = network.segments.find((segment) => segment.id === 'H-0-0');
    if (!street) throw new Error('fixture');
    (street as { surface: unknown }).surface = undefined;
    const report = validateCityNetwork(network);
    expect(report.issues.some((issue) => issue.code === 'missing-surface' && issue.segmentIds[0] === 'H-0-0')).toBe(true);
  });

  it('reports a removed segment that a connection still names, with its id in the message', () => {
    const network = cloneNetwork(base);
    network.segments = network.segments.filter((segment) => segment.id !== 'V-2-2');
    const report = validateRoadNetwork(network);
    expect(report.valid).toBe(false);
    expect(report.issues.some((issue) => issue.segmentIds.includes('V-2-2'))).toBe(true);
  });

  it('reports a junction whose port is not on an axis of its centre', () => {
    const network = cloneNetwork(base);
    const junction = network.segments.find((segment) => segment.id === 'J-2-2');
    const port = junction?.ports[0];
    if (!junction || !port) throw new Error('fixture');
    port.position = { ...port.position, x: port.position.x + 3, z: port.position.z + 3 };
    const report = validateCityNetwork(network);
    expect(report.issues.some((issue) => issue.code === 'junction-centre' && issue.segmentIds[0] === 'J-2-2')).toBe(true);
  });
});

describe('district connectivity (test C)', () => {
  const network = buildCityNetwork();
  const graph = buildLaneGraph(network);
  const spawn = graph.byId.get('H-1-2:F:0');

  /** Every lane reachable from the spawn lane by following any successor (routes, not one choice). */
  function reachableFromSpawn(): Set<string> {
    const seen = new Set<string>();
    const queue: string[] = [spawn?.id ?? ''];
    while (queue.length > 0) {
      const id = queue.pop();
      if (id === undefined || seen.has(id)) continue;
      seen.add(id);
      for (const next of graph.byId.get(id)?.successorIds ?? []) queue.push(next);
    }
    return seen;
  }

  it('can route from the spawn to a lane in every district', () => {
    const reachable = reachableFromSpawn();
    const districtsReached = new Set<DistrictId>();
    for (const id of reachable) {
      const lane = graph.byId.get(id);
      if (!lane || lane.kind !== 'segment') continue;
      const mid = lane.points[Math.floor(lane.points.length / 2)];
      if (!mid) continue;
      const district = districtOfPoint(mid.x, mid.z);
      if (district) districtsReached.add(district);
    }
    for (const district of Object.keys(DISTRICT_LABELS) as DistrictId[]) {
      expect(districtsReached.has(district), `district ${DISTRICT_LABELS[district]} reachable`).toBe(true);
    }
  });

  it('reaches the highway from the spawn', () => {
    const reachable = reachableFromSpawn();
    const highwayLanes = [...reachable].filter((id) => id.startsWith(`V-${CITY_HIGHWAY_COLUMN}-`));
    expect(highwayLanes.length).toBeGreaterThan(0);
  });

  it('every street lane belongs to a strongly connected class, so no district is cut off', () => {
    const report = validateCityNetwork(network);
    expect(report.issues.filter((issue) => issue.code === 'unreachable-segment')).toEqual([]);
  });

  it('district centres are inside their cells and the cell grid covers the whole city', () => {
    for (let j = CITY_CELL_INDEX_MIN; j <= CITY_CELL_INDEX_MAX; j += 1) {
      for (let i = CITY_CELL_INDEX_MIN; i <= CITY_CELL_INDEX_MAX; i += 1) {
        const c = cellCentre(i, j);
        expect(c.x).toBeGreaterThan(nodeX(i));
        expect(c.x).toBeLessThan(nodeX(i + 1));
        expect(c.z).toBeGreaterThan(nodeZ(j));
        expect(c.z).toBeLessThan(nodeZ(j + 1));
      }
    }
  });
});

describe('spawn and drivable area (test D)', () => {
  const network = buildCityNetwork();
  const boundary = buildRoadBoundary(network);

  it('spawns on the road with clearance from both edges', () => {
    const d = signedDistance(boundary, CITY_SPAWN.position.x, CITY_SPAWN.position.z);
    expect(d.segmentId).toBe('H-1-2');
    // Lane 0 sits 1.8 m from the centreline; the boundary is 10.2 m out, so the spawn is 8.4 m inside.
    expect(d.distance).toBeLessThan(-(NETWORK_PROFILE.boundaryHalfWidthMeters - 1.8) + 0.05);
    expect(d.distance).toBeLessThan(-5);
  });

  it('keeps every street centreline and both sides of it drivable between the junction pads', { timeout: 60000 }, () => {
    // The ends of a street sit on the edge of the junction pad, where distance is exactly zero. That seam is covered by
    // the junction test below, so this test samples the interior, at least 2 m from either end.
    for (const segment of network.segments) {
      if (!segment.centerline) continue;
      const { points, s } = segment.centerline;
      const length = s[s.length - 1] ?? 0;
      // Every centreline sample, seven offsets on each side. Full density runs in about 2 s with the grid distance.
      for (let k = 0; k < points.length; k += 1) {
        const along = s[k] ?? 0;
        if (along < 2 || along > length - 2) continue;
        const p = points[k];
        const h = points[k + 1] ?? p;
        if (!p || !h) continue;
        const heading = Math.atan2(h.x - p.x, h.z - p.z);
        for (let offset = -7.2; offset <= 7.2; offset += 2.4) {
          const x = p.x + Math.cos(heading) * offset;
          const z = p.z - Math.sin(heading) * offset;
          expect(signedDistance(boundary, x, z).distance, `${segment.id} at ${k}`).toBeLessThan(0);
        }
      }
    }
  });

  it('keeps every junction pad drivable across its full square', () => {
    for (const segment of network.segments) {
      if (segment.kind !== 'junction' || !segment.junction) continue;
      const { centre, halfSizeMeters } = segment.junction;
      for (let dx = -halfSizeMeters + 0.5; dx <= halfSizeMeters - 0.5; dx += 2) {
        for (let dz = -halfSizeMeters + 0.5; dz <= halfSizeMeters - 0.5; dz += 2) {
          const d = signedDistance(boundary, centre.x + dx, centre.z + dz);
          expect(d.distance, `${segment.id} at ${dx},${dz}`).toBeLessThan(0);
        }
      }
    }
  });
});

describe('service road (finite city)', () => {
  const graph = buildLaneGraph(buildCityNetwork());

  /** Every lane reachable from `start` by following successor ids (the lanes a vehicle can drive through). */
  function reachableFrom(start: string): Set<string> {
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const lane = graph.byId.get(queue.shift()!);
      for (const next of lane?.successorIds ?? []) {
        if (seen.has(next) || !graph.byId.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return seen;
  }

  const lanesOf = (ownerId: string, direction: 'F' | 'R'): string[] =>
    graph.lanes.filter((lane) => lane.ownerId === ownerId && lane.direction === direction).map((lane) => lane.id);

  it('has two-way lanes on the service road and on both stubs', () => {
    for (const ownerId of ['S-service', 'V-10-14b', 'V-11-14b']) {
      expect(lanesOf(ownerId, 'F').length, `${ownerId} forward`).toBeGreaterThan(0);
      expect(lanesOf(ownerId, 'R').length, `${ownerId} reverse`).toBeGreaterThan(0);
    }
  });

  it('a car on the lower street reaches the service road, and the service road reaches the highway stubs', () => {
    const fromStreet = reachableFrom(lanesOf('V-10-14', 'F')[0]!);
    expect([...fromStreet].some((id) => graph.byId.get(id)?.ownerId === 'S-service')).toBe(true);

    const fromRoad = reachableFrom(lanesOf('S-service', 'F')[0]!);
    expect([...fromRoad].some((id) => graph.byId.get(id)?.ownerId === 'V-11-14b')).toBe(true);

    const fromRoadBack = reachableFrom(lanesOf('S-service', 'R')[0]!);
    expect([...fromRoadBack].some((id) => graph.byId.get(id)?.ownerId === 'V-10-14b')).toBe(true);
  });

  it('the service road sits south of the highway carriageway, and its stubs join the service junctions to the highway pads', () => {
    const network = buildCityNetwork();
    const road = network.segments.find((segment) => segment.id === 'S-service');
    expect(road).toBeDefined();
    const stubs = network.connections.filter((connection) => connection.id.startsWith('C-V-10-14b') || connection.id.startsWith('C-V-11-14b'));
    expect(stubs).toHaveLength(4);
    const highwayZ = nodeZ(CITY_DIVISION3_HIGHWAY_ROW);
    expect(serviceRoadZ()).toBeLessThan(highwayZ - NETWORK_BOUNDARY_HALF_WIDTH_METERS);
  });
});
