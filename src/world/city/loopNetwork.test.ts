import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { WORLD_WRAP_CONFIG } from '../../config/worldWrapConfig';
import { validateRoadNetwork } from '../roadValidation';
import { validateCityNetwork } from './cityValidation';
import { buildCityNetwork, buildLoopCityNetwork, junctionArms } from './cityNetwork';
import { buildCityScenery } from './cityScenery';
import { fieldOrigins, isFieldBlockedStreet } from './farmLayout';
import { isEastLaunchLipStreet, isLaunchLipStreet } from './launchLip';
import { buildLoopScenery } from './loopScenery';
import { TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, isMountainDeckStreet, isTunnelInteriorNode, isTunnelPortalStreet } from './cityLayout';

const PERIOD = WORLD_WRAP_CONFIG.periodNodes * WORLD_WRAP_CONFIG.nodeSpacingMeters;
const N = WORLD_WRAP_CONFIG.periodNodes;
/** The interior tunnel nodes. Each has two pads: the tunnel's (at the floor) and the mountain road's (at the deck). */
const UNDERPASS_NODES = TUNNEL_LAST_NODE - TUNNEL_FIRST_NODE - 1;
/** The overpass (Division 3) and the five interior tunnel nodes. Each split node adds one junction. */
const SPLIT_NODES = 1 + UNDERPASS_NODES;
/** The mountain road (the deck): one street per interior node pair, from the first interior node to the last. */
const DECK_STREETS = TUNNEL_LAST_NODE - TUNNEL_FIRST_NODE - 2;
/** Farm fields (farmLayout.ts): each removes one junction (its middle node), three streets, and one connection. */
const FIELDS = fieldOrigins().length;
/** The service road (cityLayout.ts): two junctions, two stubs and the road itself. */
const SERVICE_JUNCTIONS = 2;
const SERVICE_STREETS = 3;

/** The north-south streets at the two tunnel mouths, on the highway row and the row below it. They are not built. */
const PORTAL_STREETS = 4;

/** Whether the north-south street V-i-j is built (it is not a farm street or a portal street). */
function vStreetBuilt(i: number, j: number): boolean {
  return !isFieldBlockedStreet('V', i, j) && !isTunnelPortalStreet('V', i, j);
}

/** Arms a loop junction has once the farm streets are removed: four on the open lattice, fewer beside a field or a portal. */
function loopArms(i: number, j: number): number {
  let arms = 4;
  if (!vStreetBuilt(i, j)) arms -= 1;
  if (!vStreetBuilt(i, j - 1)) arms -= 1;
  if (isFieldBlockedStreet('H', i, j)) arms -= 1;
  if (isFieldBlockedStreet('H', i - 1, j)) arms -= 1;
  return arms;
}

/** Arms of a tunnel interior node's mountain pad: the deck's streets on either side, and the north and south streets. */
function mountainPadArms(i: number, j: number): number {
  let arms = 0;
  if (isMountainDeckStreet(i, j)) arms += 1;
  if (isMountainDeckStreet(i - 1, j)) arms += 1;
  // The launch lips, on the deck pad's west side and (the mirror) its east side (launchLip.ts).
  if (isLaunchLipStreet(i, j)) arms += 1;
  if (isEastLaunchLipStreet(i, j)) arms += 1;
  if (vStreetBuilt(i, j)) arms += 1;
  if (vStreetBuilt(i, j - 1)) arms += 1;
  return arms;
}

describe('looping city network', () => {
  const loop = buildLoopCityNetwork();

  it('declares the period and builds one period of the lattice', () => {
    expect(loop.periodMeters).toBe(PERIOD);
    const junctions = loop.segments.filter((segment) => segment.kind === 'junction');
    // The fuel forecourt (S-fuel) is a spur with no junction: it has its own test (fuelForecourt.test.ts), not a lattice street.
    const streets = loop.segments.filter((segment) => segment.kind !== 'junction' && segment.id !== 'S-fuel');
    // The overpass node and the five interior tunnel nodes are each split into two pads (one junction more apiece).
    // The mountain road adds four deck streets. The service road (cityLayout.ts) adds two three-arm junctions and three
    // streets (its road and two stubs).
    expect(junctions).toHaveLength(N * N + SPLIT_NODES - FIELDS + SERVICE_JUNCTIONS);
    // Two launch lips (launchLip.ts, west and east), each a street with one connection.
    expect(streets).toHaveLength(2 * N * N - 3 * FIELDS - PORTAL_STREETS + DECK_STREETS + SERVICE_STREETS + 2);
    // Two connections per street, except the dirt access road, which ends at the barn, and the two lips, which have one each.
    expect(loop.connections).toHaveLength(2 * (2 * N * N - 3 * FIELDS - PORTAL_STREETS + DECK_STREETS + SERVICE_STREETS + 2) - FIELDS - 2);
  });

  it('gives every junction its four arms less the farm streets it lacks, so every seam is joined on both axes (an underpass pad has two)', () => {
    for (const segment of loop.segments.filter((item) => item.kind === 'junction')) {
      // The service road's junctions have three arms (north, south, and the road), not four.
      if (segment.id.startsWith('J-service-')) {
        expect(segment.ports.length, segment.id).toBe(3);
        continue;
      }
      const match = /^J-(-?\d+)-(-?\d+)(-(H|V|M))?$/.exec(segment.id);
      expect(match, segment.id).not.toBeNull();
      const i = Number(match?.[1]);
      const j = Number(match?.[2]);
      // A tunnel's floor pad (-H) has its two tunnel arms. A tunnel's mountain pad (-M) has the deck and the north-south
      // streets. An overpass's highway pad (-H) and cross pad (-V) each have their own arms, so they are counted apart.
      if (/-M$/.test(segment.id)) expect(segment.ports.length, segment.id).toBe(mountainPadArms(i, j));
      else if (isTunnelInteriorNode(i, j) && /-H$/.test(segment.id)) expect(segment.ports.length, segment.id).toBe(2);
      else if (/-(H|V)$/.test(segment.id)) expect(segment.ports.length, segment.id).toBeGreaterThanOrEqual(1);
      else expect(segment.ports.length, segment.id).toBe(loopArms(i, j));
    }
    // The finite layout's arm rule gives its first node (-6, 7) three arms, since nothing lies west of it. The loop's arms
    // come from its own lattice, so the same node has four there.
    expect(junctionArms(WORLD_WRAP_CONFIG.firstNodeIndex, 7)).toHaveLength(3);
  });

  it('joins the east edge to the west edge and the north edge to the south edge by connection id', () => {
    // The lattice runs nodes -6 to 23, so the last street on each axis is 23 to 24, and node 24 is node -6.
    const east = loop.connections.find((connection) => connection.id === 'C-H-23-0-end');
    expect(east?.a.segmentId).toBe('H-23-0');
    expect(east?.b.segmentId).toBe('J--6-0');
    const north = loop.connections.find((connection) => connection.id === 'C-V-0-23-end');
    expect(north?.b.segmentId).toBe('J-0--6');
  });

  it('validates on the torus: every port gap is measured across the period', () => {
    expect(validateRoadNetwork(loop).valid).toBe(true);
    expect(validateCityNetwork(loop).valid).toBe(true);
  });

  it('keeps the literal lane ids that the existing race and traffic tests name', () => {
    const graph = buildLaneGraph(loop);
    for (const id of ['H-0-0:F:0', 'H-2-0:F:0', 'V-3-1:F:0', 'H-0-1:R:0', 'V-0-0:R:0', 'V-4-1:F:0', 'H-1-4:R:0']) {
      expect(graph.byId.has(id), id).toBe(true);
    }
  });

  it('does not change the finite city', () => {
    const finite = buildCityNetwork();
    expect(finite.periodMeters).toBeUndefined();
    // The finite city builds its nodes from CITY_NODE_INDEX_MIN to CITY_NODE_INDEX_MAX inclusive: periodNodes + 1 per axis.
    // Plus the service road's two junctions (cityLayout.ts). The loop has no service road.
    expect(finite.segments.filter((segment) => segment.kind === 'junction')).toHaveLength((N + 1) * (N + 1) + SPLIT_NODES - FIELDS + 2);
  });
});

describe('loop scenery', () => {
  const loop = buildLoopScenery(PERIOD);
  const full = buildCityScenery();
  // The base domain is [origin, origin + period), aligned to the lattice.
  const origin = WORLD_WRAP_CONFIG.baseOriginMeters;
  const inside = (x: number, z: number): boolean =>
    x >= origin && x < origin + PERIOD && z >= origin && z < origin + PERIOD;

  it('places every object inside the base domain, so each has one canonical chunk', () => {
    for (const tree of loop.trees) expect(inside(tree.x, tree.z)).toBe(true);
    for (const lamp of loop.lamps) expect(inside(lamp.x, lamp.z)).toBe(true);
    for (const sign of loop.signs) expect(inside(sign.x, sign.z)).toBe(true);
    for (const building of loop.buildings) {
      expect(inside((building.footprint.x0 + building.footprint.x1) / 2, (building.footprint.z0 + building.footprint.z1) / 2)).toBe(true);
    }
  });

  it('builds each seam object once: no two lamps share a position', () => {
    const seen = new Set<string>();
    for (const lamp of loop.lamps) {
      const key = `${lamp.x.toFixed(4)},${lamp.z.toFixed(4)}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it('builds fewer street lamps than the finite city, which has the far row and column too', () => {
    expect(loop.lamps.length).toBeLessThan(full.lamps.length);
    expect(loop.lamps.length).toBeGreaterThan(0);
  });

  it('keeps every landmark part with a kept building, and nothing else', () => {
    const keptIds = new Set(loop.buildings.map((building) => building.id));
    for (const part of loop.landmarkParts) expect(keptIds.has(part.landmarkId)).toBe(true);
  });
});
