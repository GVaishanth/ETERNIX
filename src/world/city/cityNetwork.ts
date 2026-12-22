import type { Vec3 } from '../../core/types';
import { buildJunction, buildStraight, HIGHWAY_PROFILE, NETWORK_PROFILE, type JunctionArm, type RoadProfile } from '../roadBuilders';
import type { RoadConnection, RoadNetwork, RoadSegment } from '../roadTypes';
import { validateRoadNetwork } from '../roadValidation';
import { WORLD_WRAP_CONFIG } from '../../config/worldWrapConfig';
import { wrapIndex } from '../wrap/worldWrap';
import { fieldOrigins, isFarmAccessStreet, isFieldBlockedStreet } from './farmLayout';
import {
  DECK_RAMP_TERRACE_SIDE,
  deckRampHeightMeters,
  isDeckRampStreet,
  CITY_CELL_INDEX_MAX,
  CITY_CELL_INDEX_MIN,
  CITY_HIGHWAY_COLUMN,
  CITY_DIVISION3_HIGHWAY_ROW,
  CITY_HIGHWAY_ROW,
  CITY_HIGHWAY_SPEED_MPS,
  CITY_ID,
  CITY_NODE_INDEX_MAX,
  CITY_NODE_INDEX_MIN,
  CITY_NODE_SPACING_METERS,
  CITY_SPAWN,
  CITY_STREET_SPEED_MPS,
  TUNNEL_FLOOR_METERS,
  OVERPASS_DECK_METERS,
  highwayNodeHeightMeters,
  isDirtStreet,
  isOverpassNode,
  isTunnelStreet,
  isTunnelPortalStreet,
  isTunnelInteriorNode,
  isMountainDeckStreet,
  nodeExists,
  nodeHeightMeters,
  nodeX,
  nodeZ,
  SERVICE_BLOCK_ROW,
  SERVICE_EAST_NODE,
  SERVICE_STUB_METERS,
  SERVICE_WEST_NODE,
  armStreetProfile,
  padProfileAt,
  serviceJunctionHeightMeters,
  serviceRoadZ,
  streetProfileOf,
} from './cityLayout';
import { validateCityNetwork } from './cityValidation';
import { fuelForecourtLayout } from './roadsideLayout';
import { LAUNCH_LIP_LENGTH_METERS, type LaunchLipSide, isEastLaunchLipStreet, isLaunchLipStreet, launchLipHeading, launchLipHeightMeters, launchLipId, launchLipNode, launchLipStartFor } from './launchLip';

/*
 * Builds the logical road network of the populated city from cityLayout.ts with the Part 3 builders. The same segment,
 * port, and connection model as the test circuit is used. Pure: no Three.js, no randomness.
 *
 * Segment ids: junctions J-i-j, east-west streets H-i-j, north-south streets V-i-j, using the index space of
 * cityLayout.ts (negative indices outside the original core). Connection ids C-<segment>-<port> for each street end.
 *
 * Two lattices share one builder. The finite city (buildCityNetwork) is unchanged. The looping city
 * (buildLoopCityNetwork) builds one period of the lattice and joins its east edge to its west edge and its north edge to
 * its south edge. Its network declares periodMeters, so validation compares ports on the torus.
 */

const EAST = Math.PI / 2;
const NORTH = 0;

/** Lattice description. The finite city and the loop differ only in range, node wrapping, and period. */
interface LatticeSpec {
  id: string;
  name: string;
  /** Lowest and highest node index built on each axis (inclusive). */
  nodeMin: number;
  nodeMax: number;
  /** Lowest and highest cell index built on each axis (inclusive). A cell's lower-left node is (i, j). */
  cellMin: number;
  cellMax: number;
  /** Maps a node index to the node a street reaches. Identity for the finite city, a period wrap for the loop. */
  wrapNode: (index: number) => number;
  /** True when a node exists in the lattice, before wrapping. */
  nodeExists: (i: number, j: number) => boolean;
  /** Torus period in metres, or undefined for a finite network. */
  periodMeters?: number;
  /** True when the service road is built (finite city and loop). It splits the two streets at SERVICE_*_NODE. */
  serviceRoad: boolean;
}

const FINITE_SPEC: LatticeSpec = {
  id: CITY_ID,
  name: 'Veldmoor',
  nodeMin: CITY_NODE_INDEX_MIN,
  nodeMax: CITY_NODE_INDEX_MAX,
  cellMin: CITY_CELL_INDEX_MIN,
  cellMax: CITY_CELL_INDEX_MAX,
  wrapNode: (index) => index,
  nodeExists,
  serviceRoad: true,
};

/**
 * The looping city. Nodes and cells run over one period, nodeMin .. nodeMin + periodNodes - 1. The node one past the
 * last is the first node again, so the duplicate node the finite layout builds at the far edge is not built here.
 */
const LOOP_FIRST_NODE = WORLD_WRAP_CONFIG.firstNodeIndex;
const LOOP_LAST_NODE = WORLD_WRAP_CONFIG.firstNodeIndex + WORLD_WRAP_CONFIG.periodNodes - 1;
const LOOP_SPEC: LatticeSpec = {
  id: `${CITY_ID}-loop`,
  name: 'Veldmoor Loop',
  nodeMin: LOOP_FIRST_NODE,
  nodeMax: LOOP_LAST_NODE,
  cellMin: LOOP_FIRST_NODE,
  cellMax: LOOP_LAST_NODE,
  wrapNode: (index) => wrapIndex(index, LOOP_FIRST_NODE, WORLD_WRAP_CONFIG.periodNodes),
  nodeExists: (i, j) => i >= LOOP_FIRST_NODE && i <= LOOP_LAST_NODE && j >= LOOP_FIRST_NODE && j <= LOOP_LAST_NODE,
  periodMeters: WORLD_WRAP_CONFIG.periodNodes * WORLD_WRAP_CONFIG.nodeSpacingMeters,
  serviceRoad: true,
};

/** A street that is not built: a farm field's closed street, or a north-south street at a tunnel portal. */
function isClosedStreet(orientation: 'H' | 'V', i: number, j: number): boolean {
  return isFieldBlockedStreet(orientation, i, j) || isTunnelPortalStreet(orientation, i, j);
}

/**
 * The mountain road's street from interior node (i, j) east to (i + 1, j): a city road on the deck, from the mountain pad at
 * one node to the mountain pad at the next. Its heights are the nodes' deck heights.
 */
function mountainDeckStreet(i: number, j: number): { segment: RoadSegment; connections: RoadConnection[] } {
  const half = NETWORK_PROFILE.boundaryHalfWidthMeters;
  const id = `H-${i}-${j}-M`;
  const segment = buildStraight({
    id,
    roadType: 'city',
    profile: NETWORK_PROFILE,
    surface: 'asphalt',
    start: { position: { x: nodeX(i) + half, y: nodeHeightMeters(i, j), z: nodeZ(j) }, heading: EAST },
    endHeightMeters: nodeHeightMeters(i + 1, j),
    lengthMeters: CITY_NODE_SPACING_METERS - 2 * half,
    speedLimitMps: CITY_STREET_SPEED_MPS,
  });
  return {
    segment,
    connections: [
      { id: `C-${id}-start`, a: { segmentId: padIdAt(i, j, 'east'), portId: 'east' }, b: { segmentId: id, portId: 'start' } },
      { id: `C-${id}-end`, a: { segmentId: id, portId: 'end' }, b: { segmentId: padIdAt(i + 1, j, 'west'), portId: 'west' } },
    ],
  };
}

/** Arms that connect at node (i, j). Each arm is the street leaving the node in that direction. */
export function junctionArms(i: number, j: number): JunctionArm[] {
  return armsOf(FINITE_SPEC, i, j);
}

function armsOf(spec: LatticeSpec, i: number, j: number): JunctionArm[] {
  // An arm is absent when its street is not built (the field's closed streets, farmLayout.ts), as well as off the grid.
  const arms: JunctionArm[] = [];
  if (spec.nodeExists(i, spec.wrapNode(j + 1)) && !isClosedStreet('V', i, j)) arms.push('north');
  if (spec.nodeExists(spec.wrapNode(i + 1), j) && !isFieldBlockedStreet('H', i, j)) arms.push('east');
  if (spec.nodeExists(i, spec.wrapNode(j - 1)) && !isClosedStreet('V', i, j - 1)) arms.push('south');
  if (spec.nodeExists(spec.wrapNode(i - 1), j) && !isFieldBlockedStreet('H', i - 1, j)) arms.push('west');
  return arms;
}

/** The middle node of a farm field. No junction is built there: the barn's access road ends on it (farmLayout.ts). */
function isFieldCentreNode(i: number, j: number): boolean {
  return fieldOrigins().some((origin) => i === origin.i0 + 1 && j === origin.j0 + 1);
}

function junctionId(i: number, j: number): string {
  return `J-${i}-${j}`;
}

/**
 * The pad a street end meets at node (i, j) through a given port. An ordinary node has one pad. An overpass node has two:
 * the highway's pad (east and west ports, J-i-j-H) and the cross street's pad (north and south ports, J-i-j-V). They are
 * separate, so the cross street never joins the highway. A tunnel's interior node has two: the tunnel road's pad
 * (tunnelPadIdAt, J-i-j-H) and the mountain pad (J-i-j-M), which the deck and the north-south streets meet.
 */
function padIdAt(i: number, j: number, port: JunctionArm): string {
  if (isTunnelInteriorNode(i, j)) return `${junctionId(i, j)}-M`;
  if (!isOverpassNode(i, j)) return junctionId(i, j);
  return `${junctionId(i, j)}-${port === 'east' || port === 'west' ? 'H' : 'V'}`;
}

/** The pad the tunnel road's street ends meet at node (i, j): the tunnel's own pad at an interior node, else the ordinary pad. */
function tunnelPadIdAt(i: number, j: number): string {
  return isTunnelInteriorNode(i, j) ? `${junctionId(i, j)}-H` : junctionId(i, j);
}

/** The arm profiles of a junction, for its ports' widths. */
function armProfilesAt(i: number, j: number, arms: readonly JunctionArm[]): Partial<Record<JunctionArm, RoadProfile>> {
  const profiles: Partial<Record<JunctionArm, RoadProfile>> = {};
  for (const arm of arms) profiles[arm] = armStreetProfile(i, j, arm);
  return profiles;
}

/** A north-south street at node (i, SERVICE_BLOCK_ROW) that meets the service road: it stops at the service junction. */
function isServiceSplitStreet(spec: LatticeSpec, i: number, j: number): boolean {
  return spec.serviceRoad && j === SERVICE_BLOCK_ROW && (i === SERVICE_WEST_NODE || i === SERVICE_EAST_NODE);
}

function serviceJunctionId(i: number): string {
  return `J-service-${i}`;
}

/**
 * The service road: a three-arm junction at each of the two split streets, a stub from each junction north to the
 * highway pad, and the road itself between the two junctions. Connections meet the same ports the grid uses.
 */
function serviceRoadParts(half: number, heightAt: (i: number, j: number) => number): { segments: RoadSegment[]; connections: RoadConnection[] } {
  const segments: RoadSegment[] = [];
  const connections: RoadConnection[] = [];
  const z = serviceRoadZ();
  const yWest = serviceJunctionHeightMeters(SERVICE_WEST_NODE, heightAt);
  const yEast = serviceJunctionHeightMeters(SERVICE_EAST_NODE, heightAt);

  for (const i of [SERVICE_WEST_NODE, SERVICE_EAST_NODE]) {
    const arms: JunctionArm[] = i === SERVICE_WEST_NODE ? ['north', 'south', 'east'] : ['north', 'south', 'west'];
    const y = i === SERVICE_WEST_NODE ? yWest : yEast;
    segments.push(buildJunction({ id: serviceJunctionId(i), centre: { x: nodeX(i), y, z }, arms }));
    // The stub runs from the service junction's north port to the highway pad's south port.
    const stubId = `V-${i}-${SERVICE_BLOCK_ROW}b`;
    segments.push(
      buildStraight({
        id: stubId,
        roadType: 'city',
        surface: 'asphalt',
        start: { position: { x: nodeX(i), y, z: z + half }, heading: NORTH },
        endHeightMeters: heightAt(i, CITY_DIVISION3_HIGHWAY_ROW),
        lengthMeters: SERVICE_STUB_METERS,
        speedLimitMps: CITY_STREET_SPEED_MPS,
      }),
    );
    connections.push(
      { id: `C-${stubId}-start`, a: { segmentId: serviceJunctionId(i), portId: 'north' }, b: { segmentId: stubId, portId: 'start' } },
      {
        id: `C-${stubId}-end`,
        a: { segmentId: stubId, portId: 'end' },
        b: { segmentId: padIdAt(i, CITY_DIVISION3_HIGHWAY_ROW, 'south'), portId: 'south' },
      },
    );
  }

  const id = 'S-service';
  const x0 = nodeX(SERVICE_WEST_NODE) + half;
  const x1 = nodeX(SERVICE_EAST_NODE) - half;
  segments.push(
    buildStraight({
      id,
      roadType: 'city',
      surface: 'asphalt',
      start: { position: { x: x0, y: yWest, z }, heading: EAST },
      endHeightMeters: yEast,
      lengthMeters: x1 - x0,
      speedLimitMps: CITY_STREET_SPEED_MPS,
    }),
  );
  connections.push(
    { id: `C-${id}-start`, a: { segmentId: serviceJunctionId(SERVICE_WEST_NODE), portId: 'east' }, b: { segmentId: id, portId: 'start' } },
    { id: `C-${id}-end`, a: { segmentId: id, portId: 'end' }, b: { segmentId: serviceJunctionId(SERVICE_EAST_NODE), portId: 'west' } },
  );
  return { segments, connections };
}

/**
 * The fuel forecourt: a dead-end spur from the highway's centreline at the fuel stop, running north beside the carriageway
 * (roadsideLayout.ts). It is not wired to any junction, so it has no lanes: traffic and police never route onto it. Its
 * terminal ports are the two open ends, and the road boundary makes it drivable from the highway.
 */
function fuelForecourtSegment(): RoadSegment {
  const forecourt = fuelForecourtLayout();
  return buildStraight({
    id: 'S-fuel',
    roadType: 'spur',
    start: { position: { x: forecourt.x, y: forecourt.heightMeters, z: forecourt.z }, heading: NORTH },
    lengthMeters: forecourt.lengthMeters,
    speedLimitMps: CITY_STREET_SPEED_MPS,
    profile: NETWORK_PROFILE,
    startTerminal: true,
    endTerminal: true,
  });
}

export function buildCityNetwork(): RoadNetwork {
  return buildLattice(FINITE_SPEC);
}

/**
 * The looping city network: one period of the populated lattice, joined into a torus. It has
 * periodNodes * periodNodes junctions, every junction has four arms, and every street end meets its neighbour through the
 * period (H-7-j ends at junction J-(-4)-j, and V-i-7 ends at J-i-(-4)).
 */
export function buildLoopCityNetwork(): RoadNetwork {
  return buildLattice(LOOP_SPEC);
}

function buildLattice(spec: LatticeSpec): RoadNetwork {
  const half = NETWORK_PROFILE.boundaryHalfWidthMeters;
  const spacing = CITY_NODE_SPACING_METERS;
  const segments: RoadSegment[] = [];
  const connections: RoadConnection[] = [];

  for (let j = spec.nodeMin; j <= spec.nodeMax; j += 1) {
    for (let i = spec.nodeMin; i <= spec.nodeMax; i += 1) {
      if (!spec.nodeExists(i, j)) continue;
      if (isFieldCentreNode(i, j)) continue;
      const centre: Vec3 = { x: nodeX(i), y: nodeHeightMeters(i, j), z: nodeZ(j) };
      if (!isTunnelInteriorNode(i, j) && !isOverpassNode(i, j)) {
        const arms = armsOf(spec, i, j);
        segments.push(buildJunction({ id: junctionId(i, j), centre, arms, profile: padProfileAt(i, j, 'north'), armProfiles: armProfilesAt(i, j, arms) }));
        continue;
      }
      if (isTunnelInteriorNode(i, j)) {
        // The tunnel road's pad: east and west, at the floor and underground.
        const tunnelArms: JunctionArm[] = ['east', 'west'];
        const tunnelPad = buildJunction({
          id: tunnelPadIdAt(i, j),
          centre: { ...centre, y: TUNNEL_FLOOR_METERS },
          arms: tunnelArms,
          profile: HIGHWAY_PROFILE,
          armProfiles: armProfilesAt(i, j, tunnelArms),
        });
        tunnelPad.underground = true;
        segments.push(tunnelPad);
        // The mountain pad, at the deck height: the deck's streets on its east and west, and the north-south streets on its
        // north and south. The city profile throughout, so the deck and the mountain streets join at the same width.
        const mountainArms: JunctionArm[] = [];
        if (isMountainDeckStreet(i, j)) mountainArms.push('east');
        if (isMountainDeckStreet(i - 1, j)) mountainArms.push('west');
        // The launch lip starts on the deck pad's west side (see launchLip.ts).
        if (isLaunchLipStreet(i, j)) mountainArms.push('west');
        // The east lip is the mirror: it starts on the deck pad's east side, at the east portal.
        if (isEastLaunchLipStreet(i, j)) mountainArms.push('east');
        mountainArms.push(...armsOf(spec, i, j).filter((arm) => arm === 'north' || arm === 'south'));
        const mountainProfiles: Partial<Record<JunctionArm, RoadProfile>> = {};
        for (const arm of mountainArms) mountainProfiles[arm] = NETWORK_PROFILE;
        segments.push(buildJunction({ id: padIdAt(i, j, 'north'), centre, arms: mountainArms, profile: NETWORK_PROFILE, armProfiles: mountainProfiles }));
        continue;
      }
      // An overpass has the highway's pad on the deck and the cross street's pad beneath it.
      const arms = armsOf(spec, i, j);
      const highwayArms = arms.filter((arm) => arm === 'east' || arm === 'west');
      const streetArms = arms.filter((arm) => arm === 'north' || arm === 'south');
      segments.push(
        buildJunction({
          id: padIdAt(i, j, 'east'),
          centre: { ...centre, y: OVERPASS_DECK_METERS },
          arms: highwayArms,
          profile: padProfileAt(i, j, 'east'),
          armProfiles: armProfilesAt(i, j, highwayArms),
        }),
      );
      if (streetArms.length > 0) {
        segments.push(buildJunction({ id: padIdAt(i, j, 'north'), centre, arms: streetArms, profile: padProfileAt(i, j, 'north'), armProfiles: armProfilesAt(i, j, streetArms) }));
      }
    }
  }

  // East-west streets: H-i-j from node (i, j) east to node (i + 1, j). Start is just east of the west node.
  for (let j = spec.nodeMin; j <= spec.nodeMax; j += 1) {
    for (let i = spec.cellMin; i <= spec.cellMax; i += 1) {
      // A street inside a farm field is not built (farmLayout.ts).
      if (isFieldBlockedStreet('H', i, j)) continue;
      const id = `H-${i}-${j}`;
      const highway = j === CITY_HIGHWAY_ROW || j === CITY_DIVISION3_HIGHWAY_ROW;
      const tunnel = isTunnelStreet(i, j);
      // A tunnel street lies at the floor from end to end. Its portals (nodes 6 and 12) are flat, so the floor meets them.
      // A highway street meets the overpass deck at the overpass node, and ramps to it from its neighbour.
      const heightAt = highway ? highwayNodeHeightMeters : nodeHeightMeters;
      const startY = tunnel ? TUNNEL_FLOOR_METERS : heightAt(i, j);
      const endY = tunnel ? TUNNEL_FLOOR_METERS : heightAt(i + 1, j);
      // The street runs from the edge of its west pad to the edge of its east pad, so its length depends on both pads.
      const startHalf = padProfileAt(i, j, 'east').boundaryHalfWidthMeters;
      const endHalf = padProfileAt(spec.wrapNode(i + 1), j, 'west').boundaryHalfWidthMeters;
      const eastNodeOfStreet = spec.wrapNode(i + 1);
      const street = buildStraight({
      id,
      roadType: highway ? 'highway' : 'city',
      profile: streetProfileOf('H', i, j),
      surface: isDirtStreet(i, j) ? 'dirt' : 'asphalt',
      // The street rises from its west node to its east node. Nodes wrap, so the east node of the last street is node -4.
      start: { position: { x: nodeX(i) + startHalf, y: startY, z: nodeZ(j) }, heading: EAST },
      endHeightMeters: endY,
      lengthMeters: spacing - startHalf - endHalf,
      speedLimitMps: highway ? CITY_HIGHWAY_SPEED_MPS : CITY_STREET_SPEED_MPS,
    });
    if (tunnel) street.underground = true;
    segments.push(street);
    // The tunnel road's ends meet the tunnel's own pads; every other street meets the ordinary pad or the mountain pad.
    const startPad = tunnel ? tunnelPadIdAt(i, j) : padIdAt(i, j, 'east');
    const endPad = tunnel ? tunnelPadIdAt(eastNodeOfStreet, j) : padIdAt(eastNodeOfStreet, j, 'west');
    connections.push(
      { id: `C-${id}-start`, a: { segmentId: startPad, portId: 'east' }, b: { segmentId: id, portId: 'start' } },
      { id: `C-${id}-end`, a: { segmentId: id, portId: 'end' }, b: { segmentId: endPad, portId: 'west' } },
    );
  }
}

// The mountain road: the deck over the tunnel, from the mountain pad at one interior node to the next. It is a city road
// on the mountain, not part of the tunnel, so it has its own id (H-i-row-M) and its own pads.
for (let i = spec.cellMin; i <= spec.cellMax; i += 1) {
  if (!isMountainDeckStreet(i, CITY_HIGHWAY_ROW)) continue;
  const deck = mountainDeckStreet(i, CITY_HIGHWAY_ROW);
  segments.push(deck.segment);
  connections.push(...deck.connections);
}

// The launch lips: a spur off each end of the deck pad, rising at the launch pitch. The west lip heads west, the east lip
// (its mirror) heads east. Each far end is open to the flight zone in roadBoundary.ts, so a car that drives off the end
// leaves the road.
const LAUNCH_SIDES: readonly LaunchLipSide[] = ['west', 'east'];
for (const side of LAUNCH_SIDES) {
  const node = launchLipNode(side);
  if (!spec.nodeExists(node, CITY_HIGHWAY_ROW)) continue;
  const id = launchLipId(side);
  const lipStart = launchLipStartFor(side, NETWORK_PROFILE.boundaryHalfWidthMeters);
  const base = lipStart.y;
  const lip = buildStraight({
    id,
    roadType: 'spur',
    profile: NETWORK_PROFILE,
    surface: 'asphalt',
    start: { position: lipStart, heading: launchLipHeading(side) },
    lengthMeters: LAUNCH_LIP_LENGTH_METERS,
    heightAlong: (s: number) => launchLipHeightMeters(base, s),
    speedLimitMps: CITY_STREET_SPEED_MPS,
    // The far end is the launch point: a dead end for the road, open to the flight zone in roadBoundary.ts.
    endTerminal: true,
  });
  segments.push(lip);
  connections.push({
    id: `C-${id}-start`,
    a: { segmentId: padIdAt(node, CITY_HIGHWAY_ROW, 'north'), portId: side === 'west' ? 'west' : 'east' },
    b: { segmentId: id, portId: 'start' },
  });
}

// North-south streets: V-i-j from node (i, j) north to node (i, j + 1). The highway is the east column.
for (let i = spec.nodeMin; i <= spec.nodeMax; i += 1) {
  for (let j = spec.cellMin; j <= spec.cellMax; j += 1) {
    if (isClosedStreet('V', i, j)) continue;
    const id = `V-${i}-${j}`;
    const highway = i === CITY_HIGHWAY_COLUMN;
    const northNode = spec.wrapNode(j + 1);
    // A farm's access road is dirt and ends at the barn: its south end is a terminal port, with no junction at the middle node.
    // It is a spur (a dead end), so traffic, race opponents, and police never route onto it. Their lanes would run to the
    // barn's wall, and a car's nose reaches the wall before the lane ends. The player can still drive it (the road boundary).
    const access = isFarmAccessStreet('V', i, j);
    // A street that meets the service road stops at the service junction, which lies serviceRoadZ(): the street is shorter.
    const split = isServiceSplitStreet(spec, i, j);
    const startHalf = padProfileAt(i, j, 'north').boundaryHalfWidthMeters;
    const endHalf = split ? half : padProfileAt(i, northNode, 'south').boundaryHalfWidthMeters;
    const endLength = split ? serviceRoadZ() - half - (nodeZ(j) + startHalf) : spacing - startHalf - endHalf;
    const street = buildStraight({
      id,
      roadType: highway ? 'highway' : access ? 'spur' : 'city',
      profile: streetProfileOf('V', i, j),
      surface: isDirtStreet(i, j) || access ? 'dirt' : 'asphalt',
      start: { position: { x: nodeX(i), y: nodeHeightMeters(i, j), z: nodeZ(j) + startHalf }, heading: NORTH },
      endHeightMeters: split ? serviceJunctionHeightMeters(i, nodeHeightMeters) : nodeHeightMeters(i, j + 1),
      // The deck ramp bulges up over the mountain (an embankment), so its height is a profile, not a straight rise.
      ...(isDeckRampStreet(i, j) ? { heightAlong: (s: number) => deckRampHeightMeters(i, j, s, endLength) } : {}),
      lengthMeters: endLength,
      speedLimitMps: highway ? CITY_HIGHWAY_SPEED_MPS : CITY_STREET_SPEED_MPS,
      ...(access ? { startTerminal: true } : {}),
    });
      // The deck ramp's east side is a terrace (see DECK_RAMP_TERRACE_SIDE), so the mountain does not cut into it.
      if (isDeckRampStreet(i, j)) street.terraceSide = DECK_RAMP_TERRACE_SIDE;
      segments.push(street);
      if (!access) {
        connections.push({ id: `C-${id}-start`, a: { segmentId: padIdAt(i, j, 'north'), portId: 'north' }, b: { segmentId: id, portId: 'start' } });
      }
      const endPad = split ? { segmentId: serviceJunctionId(i), portId: 'south' } : { segmentId: padIdAt(i, northNode, 'south'), portId: 'south' };
      connections.push({ id: `C-${id}-end`, a: { segmentId: id, portId: 'end' }, b: endPad });
    }
  }

  segments.push(fuelForecourtSegment());

  if (spec.serviceRoad) {
    const service = serviceRoadParts(half, nodeHeightMeters);
    segments.push(...service.segments);
    connections.push(...service.connections);
  }

  const network: RoadNetwork = {
    id: spec.id,
    name: spec.name,
    segments,
    connections,
    spawn: { position: { ...CITY_SPAWN.position }, yawRadians: CITY_SPAWN.yawRadians },
  };
  if (spec.periodMeters !== undefined) network.periodMeters = spec.periodMeters;

  const report = validateRoadNetwork(network);
  if (!report.valid) {
    const messages = report.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.message);
    throw new Error(`City road network ${spec.id} failed connection validation: ${messages.join('; ')}`);
  }
  const cityReport = validateCityNetwork(network);
  if (!cityReport.valid) {
    const messages = cityReport.issues.map((issue) => `${issue.code} [${issue.segmentIds.join(', ')}]: ${issue.message}`);
    throw new Error(`City road network ${spec.id} failed city validation: ${messages.join('; ')}`);
  }
  return network;
}
