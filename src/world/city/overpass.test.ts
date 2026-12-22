/*
 * The overpass (Division 3). The highway (row 15, countryside) crosses the north-south street at node 4 on a deck six
 * metres up. The highway pad (J-4-15-H) is on the deck and the cross street's pad (J-4-15-V) is at the ground. Nothing
 * joins them, and the highway ramps up to the deck from node 3 and down again to node 5. These tests fix that layout,
 * the grades, and the height a car reads on each road.
 */
import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { buildRoadElevation } from '../roadElevation';
import { buildLoopCityNetwork } from './cityNetwork';
import {
  CITY_DIVISION3_HIGHWAY_ROW,
  OVERPASS_DECK_METERS,
  OVERPASS_NODE,
  highwayNodeHeightMeters,
  isOverpassNode,
  isTunnelStreet,
  isTunnelInteriorNode,
  nodeHeightMeters,
  nodeX,
  nodeZ,
} from './cityLayout';

const GRADE_LIMIT = 0.08;
const ROW = CITY_DIVISION3_HIGHWAY_ROW;
const EAST = Math.PI / 2;
const NORTH = 0;
const network = buildLoopCityNetwork();
const graph = buildLaneGraph(network);
const elevation = buildRoadElevation(graph);

function segment(id: string) {
  const found = network.segments.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no segment ${id}`);
  return found;
}

function forwardLanesOf(id: string) {
  return graph.lanes.filter((lane) => lane.kind === 'segment' && lane.ownerId === id && lane.direction === 'F');
}

/** Steepest grade on any sample pair of the lanes of a street. */
function worstGradeOf(lanes: ReturnType<typeof forwardLanesOf>): number {
  let worst = 0;
  for (const lane of lanes) {
    for (let k = 1; k < lane.points.length; k += 1) {
      const a = lane.points[k - 1];
      const b = lane.points[k];
      if (!a || !b) continue;
      const run = Math.hypot(b.x - a.x, b.z - a.z);
      if (run > 0) worst = Math.max(worst, Math.abs(b.y - a.y) / run);
    }
  }
  return worst;
}

describe('overpass: where it is', () => {
  it('is one node, on the Division 3 highway row, and it is not an underpass or in the tunnel', () => {
    expect(ROW).toBe(15);
    expect(OVERPASS_NODE).toBe(4);
    expect(isOverpassNode(OVERPASS_NODE, ROW)).toBe(true);
    expect(isOverpassNode(OVERPASS_NODE + 1, ROW)).toBe(false);
    expect(isOverpassNode(OVERPASS_NODE, ROW - 1)).toBe(false);
    expect(isTunnelInteriorNode(OVERPASS_NODE, ROW)).toBe(false);
    expect(isTunnelStreet(OVERPASS_NODE, ROW)).toBe(false);
  });

  it('the ground under the overpass is the ordinary node height, and only the highway rides the deck', () => {
    expect(nodeHeightMeters(OVERPASS_NODE, ROW)).toBeCloseTo(0, 9);
    expect(highwayNodeHeightMeters(OVERPASS_NODE, ROW)).toBeCloseTo(OVERPASS_DECK_METERS, 9);
    expect(highwayNodeHeightMeters(OVERPASS_NODE + 1, ROW)).toBeCloseTo(nodeHeightMeters(OVERPASS_NODE + 1, ROW), 9);
    expect(highwayNodeHeightMeters(OVERPASS_NODE, ROW - 1)).toBeCloseTo(nodeHeightMeters(OVERPASS_NODE, ROW - 1), 9);
  });
});

describe('overpass: the two pads', () => {
  it('the highway pad sits on the deck and is on the surface, and the cross street pad is at the ground', () => {
    const highwayPad = segment(`J-${OVERPASS_NODE}-${ROW}-H`);
    const streetPad = segment(`J-${OVERPASS_NODE}-${ROW}-V`);
    expect(highwayPad.junction?.centre.y).toBeCloseTo(OVERPASS_DECK_METERS, 9);
    expect(streetPad.junction?.centre.y).toBeCloseTo(0, 9);
    expect(highwayPad.underground).toBeFalsy();
    expect(streetPad.underground).toBeFalsy();
  });

  it('there is no single junction at the node: the two pads replace it', () => {
    expect(network.segments.some((item) => item.id === `J-${OVERPASS_NODE}-${ROW}`)).toBe(false);
  });

  it('the highway pad has only east and west arms, and the street pad only north and south', () => {
    const connectorsOf = (padId: string) => graph.lanes.filter((lane) => lane.kind === 'connector' && lane.ownerId === padId);
    const highwayConnectors = connectorsOf(`J-${OVERPASS_NODE}-${ROW}-H`);
    const streetConnectors = connectorsOf(`J-${OVERPASS_NODE}-${ROW}-V`);
    expect(highwayConnectors.length).toBeGreaterThan(0);
    expect(streetConnectors.length).toBeGreaterThan(0);
    for (const lane of highwayConnectors) for (const point of lane.points) expect(point.y, lane.id).toBeCloseTo(OVERPASS_DECK_METERS, 9);
    for (const lane of streetConnectors) for (const point of lane.points) expect(point.y, lane.id).toBeCloseTo(0, 9);
  });

  it('no connection joins the highway pad to the cross street pad, so the two roads share no lane', () => {
    const highwayPad = `J-${OVERPASS_NODE}-${ROW}-H`;
    const streetPad = `J-${OVERPASS_NODE}-${ROW}-V`;
    const joined = network.connections.some(
      (connection) =>
        (connection.a.segmentId === highwayPad && connection.b.segmentId === streetPad) ||
        (connection.a.segmentId === streetPad && connection.b.segmentId === highwayPad),
    );
    expect(joined).toBe(false);
  });
});

describe('overpass: the ramps', () => {
  it('the highway climbs from node 3 to the deck, and drops from the deck to node 5', () => {
    const up = forwardLanesOf(`H-${OVERPASS_NODE - 1}-${ROW}`);
    const down = forwardLanesOf(`H-${OVERPASS_NODE}-${ROW}`);
    expect(up.length).toBeGreaterThan(0);
    expect(down.length).toBeGreaterThan(0);
    for (const lane of up) {
      expect(lane.points[0]?.y ?? NaN).toBeCloseTo(0, 6);
      expect(lane.points[lane.points.length - 1]?.y ?? NaN).toBeCloseTo(OVERPASS_DECK_METERS, 6);
    }
    for (const lane of down) {
      expect(lane.points[0]?.y ?? NaN).toBeCloseTo(OVERPASS_DECK_METERS, 6);
      expect(lane.points[lane.points.length - 1]?.y ?? NaN).toBeCloseTo(0, 6);
    }
  });

  it('the ramps stay within the grade limit on every lane', () => {
    expect(worstGradeOf(forwardLanesOf(`H-${OVERPASS_NODE - 1}-${ROW}`))).toBeLessThanOrEqual(GRADE_LIMIT);
    expect(worstGradeOf(forwardLanesOf(`H-${OVERPASS_NODE}-${ROW}`))).toBeLessThanOrEqual(GRADE_LIMIT);
  });
});

describe('overpass: the height a car reads', () => {
  const x = nodeX(OVERPASS_NODE);
  const z = nodeZ(ROW);

  it('a car on the deck reads the deck, heading east over the crossing', () => {
    expect(elevation.surfaceAt(x, z, EAST, OVERPASS_DECK_METERS)?.heightMeters ?? NaN).toBeCloseTo(OVERPASS_DECK_METERS, 6);
  });

  it('a car on the cross street reads the ground, heading north under the deck', () => {
    expect(elevation.surfaceAt(x, z - 40, NORTH)?.heightMeters ?? NaN).toBeCloseTo(0, 6);
    expect(elevation.surfaceAt(x, z, NORTH, 0)?.heightMeters ?? NaN).toBeCloseTo(0, 6);
  });

  it('a car on the cross street reads the ground even when it is handed the deck height as a hint', () => {
    expect(elevation.surfaceAt(x, z - 40, NORTH, OVERPASS_DECK_METERS)?.heightMeters ?? NaN).toBeCloseTo(0, 6);
  });
});
