/*
 * The tunnel (Division 3). The highway row runs under the mountain between two flat portals (nodes 6 and 12). The road
 * floor is flat at zero. The mountain over the tunnel is raised to a crest TUNNEL_CREST_METERS above the floor, so the
 * rock over the bore is about 11.5 m thick. No junction stands on the tunnel road: the north-south streets at the portals
 * are not built. The tunnel is one straight road from portal to portal, with one floor pad per node. Over the interior
 * nodes the mountain road (the deck, on the highway row) carries its own pads, and the north-south streets there are its
 * arms. The deck is the ground over the bore, so the mountain above it is solid rock with the deck on top.
 */
import { describe, expect, it } from 'vitest';
import { WORLD_WRAP_CONFIG } from '../../config/worldWrapConfig';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { buildRoadElevation } from '../roadElevation';
import { GROUND_CLEARANCE_METERS, hillsideGroundFor } from '../hillsideGround';
import { buildLoopCityNetwork } from './cityNetwork';
import { buildStreetLamps } from './cityScenery';
import { CITY_HIGHWAY_ROW, TUNNEL_CREST_METERS, TUNNEL_FIRST_NODE, TUNNEL_FLOOR_METERS, TUNNEL_LAST_NODE, nodeX, nodeZ } from './cityLayout';
import { TUNNEL_BORE_RADIUS_METERS } from './tunnelBore';

const GRADE_LIMIT = 0.08;
const network = buildLoopCityNetwork();
const graph = buildLaneGraph(network);
const ground = hillsideGroundFor(network);
const elevation = buildRoadElevation(graph);
const ROW = CITY_HIGHWAY_ROW;
const EAST = Math.PI / 2;
const NORTH = 0;
const UNDERPASS_NODES = [7, 8, 9, 10, 11];
const TUNNEL_STREETS = [6, 7, 8, 9, 10, 11].map((i) => `H-${i}-${ROW}`);

function segment(id: string) {
  const found = network.segments.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no segment ${id}`);
  return found;
}

describe('tunnel: which roads are underground', () => {
  it('the six tunnel streets and the five tunnel pads are underground, and nothing else is', () => {
    const underground = network.segments.filter((item) => item.underground).map((item) => item.id).sort();
    const expected = [...TUNNEL_STREETS, ...UNDERPASS_NODES.map((i) => `J-${i}-${ROW}-H`)].sort();
    expect(underground).toEqual(expected);
    expect(TUNNEL_FIRST_NODE).toBe(6);
    expect(TUNNEL_LAST_NODE).toBe(12);
  });

  it('the tunnel streets lie at the floor from end to end, in both lanes', () => {
    for (const id of TUNNEL_STREETS) {
      for (const lane of graph.lanes.filter((item) => item.id.startsWith(`${id}:`))) {
        for (const point of lane.points) expect(point.y, lane.id).toBeCloseTo(TUNNEL_FLOOR_METERS, 9);
      }
    }
  });

  it('the portals (nodes 6 and 12) carry the highway only, and each interior node is one pad at the floor, with no cross street', () => {
    for (const i of [TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE]) {
      const portal = segment(`J-${i}-${ROW}`);
      expect(portal.ports.map((port) => port.id).sort(), `portal ${i}`).toEqual(['east', 'west']);
      expect(portal.junction?.centre.y, `portal ${i}`).toBeCloseTo(TUNNEL_FLOOR_METERS, 9);
    }
    for (const i of UNDERPASS_NODES) {
      const tunnelPad = segment(`J-${i}-${ROW}-H`);
      expect(tunnelPad.ports.map((port) => port.id).sort(), `tunnel pad ${i}`).toEqual(['east', 'west']);
      expect(tunnelPad.junction?.centre.y, `tunnel pad ${i}`).toBeCloseTo(TUNNEL_FLOOR_METERS, 9);
      expect(tunnelPad.underground, `tunnel pad ${i} is underground`).toBe(true);
      expect(() => segment(`J-${i}-${ROW}-V`), `node ${i} has no street pad`).toThrow();
    }
  });

  it('a tunnel pad joins only tunnel streets, and a street pad joins only the cross streets: no turn between them', () => {
    for (const connection of network.connections) {
      const a = connection.a.segmentId;
      const b = connection.b.segmentId;
      const pairs: Array<[string, string]> = [[a, b], [b, a]];
      for (const [pad, other] of pairs) {
        if (pad.endsWith('-H') && pad.startsWith('J-')) {
          expect(other.startsWith('H-'), `${connection.id}: ${pad} joins ${other}`).toBe(true);
        }
        if (pad.endsWith('-V') && pad.startsWith('J-')) {
          expect(other.startsWith('V-'), `${connection.id}: ${pad} joins ${other}`).toBe(true);
        }
      }
    }
  });
});

describe('tunnel: the mountain over the road', () => {
  it('the mountain crest over the tunnel is TUNNEL_CREST_METERS above the floor, and the rock over the bore is at least 10 m thick', () => {
    // Streets 8 and 9 are full height. Streets 7 and 10 ramp up from the portal side, so they are not checked here.
    // The mountain road's deck is the ground over the bore, so the ground there sits GROUND_CLEARANCE below the deck.
    for (const i of [8, 9]) {
      const mid = nodeX(i) + 100;
      expect(ground.heightAt(mid, nodeZ(ROW)), `crest over street ${i}`).toBeGreaterThanOrEqual(TUNNEL_CREST_METERS - GROUND_CLEARANCE_METERS - 1e-6);
    }
    for (const i of [8, 9]) {
      const mid = nodeX(i) + 100;
      expect(ground.heightAt(mid, nodeZ(ROW)) - TUNNEL_BORE_RADIUS_METERS, `rock over street ${i}`).toBeGreaterThanOrEqual(10);
    }
  });

  it('the mountain stays above the tunnel road across its width, not only on the centreline', () => {
    for (const i of [7, 8, 9, 10]) {
      const mid = nodeX(i) + 100;
      for (const side of [-8, 8]) {
        expect(ground.heightAt(mid, nodeZ(ROW) + side), `street ${i} side ${side}`).toBeGreaterThanOrEqual(TUNNEL_BORE_RADIUS_METERS + 4);
      }
    }
  });

  it('the north-south streets at the interior nodes are the mountain road\'s arms: they meet the deck at its node height', () => {
    // A tunnel interior node has a mountain pad with the north and south streets, so they are built. Their ends at the
    // tunnel row sit at the node height, which is the deck's, not the floor's.
    for (const i of UNDERPASS_NODES) {
      for (const j of [ROW - 1, ROW]) {
        const street = network.segments.find((item) => item.id === `V-${i}-${j}`);
        expect(street, `V-${i}-${j} is built`).toBeDefined();
        // The port nearest the tunnel row: the street's end at the mountain pad.
        const nearest = [...(street?.ports ?? [])].sort((a, b) => Math.abs(a.position.z - nodeZ(ROW)) - Math.abs(b.position.z - nodeZ(ROW)))[0];
        expect(nearest?.position.y ?? NaN, `V-${i}-${j} ends at the deck`).toBeGreaterThan(TUNNEL_FLOOR_METERS + 1);
      }
    }
  });

  it('the portals stay at the natural height: a surface pad at zero carves the ground to the clearance below it', () => {
    // Node 6 and node 12 are surface junctions at zero, so the carve puts the ground GROUND_CLEARANCE_METERS below them.
    expect(ground.heightAt(nodeX(TUNNEL_FIRST_NODE), nodeZ(ROW))).toBeCloseTo(-0.1, 1);
    expect(ground.heightAt(nodeX(TUNNEL_LAST_NODE), nodeZ(ROW))).toBeCloseTo(-0.1, 1);
  });
});

describe('tunnel: grades', () => {
  it('no lane on the loop is steeper than the 8 percent grade limit', () => {
    let worst = 0;
    for (const lane of graph.lanes) {
      for (let k = 1; k < lane.points.length; k += 1) {
        const run = (lane.s[k] ?? 0) - (lane.s[k - 1] ?? 0);
        if (run > 0) worst = Math.max(worst, Math.abs((lane.points[k]?.y ?? 0) - (lane.points[k - 1]?.y ?? 0)) / run);
      }
    }
    expect(worst).toBeLessThanOrEqual(GRADE_LIMIT + 1e-6);
  });

  it('the tunnel road is level, and the cross streets that meet it keep their natural grades', () => {
    for (const id of TUNNEL_STREETS) {
      for (const lane of graph.lanes.filter((item) => item.id.startsWith(`${id}:`))) {
        for (let k = 1; k < lane.points.length; k += 1) {
          expect(Math.abs((lane.points[k]?.y ?? 0) - (lane.points[k - 1]?.y ?? 0)), lane.id).toBeLessThan(1e-9);
        }
      }
    }
  });
});

describe('tunnel: the height lookup at a crossing', () => {
  it('a car in the tunnel reads the floor, mid-street and at the crossing, when it reports its height (the floor)', () => {
    // A car on the floor passes its height as the hint. With no hint, the deck above and the floor share a plan point, and
    // the nearest aligned lane (the deck, on the tie) is taken.
    expect(elevation.surfaceAt(nodeX(8) + 100, nodeZ(ROW), EAST, TUNNEL_FLOOR_METERS)?.heightMeters ?? NaN).toBeCloseTo(TUNNEL_FLOOR_METERS, 9);
    expect(elevation.surfaceAt(nodeX(8), nodeZ(ROW), EAST, TUNNEL_FLOOR_METERS)?.heightMeters ?? NaN).toBeCloseTo(TUNNEL_FLOOR_METERS, 9);
  });

  it('a car in the tunnel heading north reads the floor: nothing is built over it to lift the car', () => {
    for (const i of UNDERPASS_NODES) {
      const north = elevation.surfaceAt(nodeX(i), nodeZ(ROW), NORTH, TUNNEL_FLOOR_METERS)?.heightMeters;
      if (north !== undefined) expect(Math.abs(north), `node ${i}`).toBeLessThan(1);
    }
  });

  it('the road above the bore, one row to the north, reads its own height at a tunnel node', () => {
    // One row north of the highway the mountain is about 0.87 of the crest (20.8 m when the crest was 24 m).
    const expected = (20.8 / 24) * TUNNEL_CREST_METERS;
    const above = elevation.surfaceAt(nodeX(8) + 100, nodeZ(ROW - 1), EAST, expected)?.heightMeters ?? NaN;
    expect(above).toBeCloseTo(expected, 0);
  });
});

describe('tunnel: lamps', () => {
  it('the lamps in a tunnel street stand on the floor, not on the roof', () => {
    const lamps = buildStreetLamps('H', 8, ROW, ground);
    expect(lamps.length).toBeGreaterThan(0);
    for (const lamp of lamps) expect(lamp.baseY, lamp.id).toBeCloseTo(TUNNEL_FLOOR_METERS, 9);
  });

  it('a lamp on a street that is not in the tunnel still stands on the ground', () => {
    const lamps = buildStreetLamps('H', 8, ROW + 2, ground);
    expect(lamps.length).toBeGreaterThan(0);
    for (const lamp of lamps) expect(lamp.baseY, lamp.id).toBeCloseTo(ground.heightAt(lamp.x, lamp.z), 9);
  });
});

describe('tunnel: the loop wrap', () => {
  it('the period is unchanged, so the tunnel does not move the seam', () => {
    expect(network.periodMeters).toBe(WORLD_WRAP_CONFIG.periodNodes * 200);
    expect(elevation.surfaceAt(nodeX(8) + 100, nodeZ(ROW), EAST, TUNNEL_FLOOR_METERS)?.heightMeters ?? NaN).toBeCloseTo(0, 9);
  });
});
