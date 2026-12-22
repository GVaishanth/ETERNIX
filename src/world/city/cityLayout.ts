import type { Vec3 } from '../../core/types';
import { WORLD_WRAP_CONFIG } from '../../config/worldWrapConfig';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS, NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import { HIGHWAY_PROFILE, NETWORK_PROFILE, type JunctionArm, type RoadProfile } from '../roadBuilders';

/*
 * City layout. Pure data: the city is described here, and cityNetwork.ts builds the logical road network from it with
 * the same builders as the test circuit. Nothing is random.
 *
 * Index space. Nodes N(i, j) sit at x = (i - 2) * 200, z = (j - 2) * 200. The original 5 x 5 core uses i, j in 0..4,
 * so every original id (J-2-2, H-0-0:F:0, ...) keeps its meaning. The populated grid extends the same lattice to
 * i, j in [CITY_NODE_INDEX_MIN, CITY_NODE_INDEX_MAX] = [-6, 24]: 31 x 31 nodes, 30 x 30 cells, 6 km square. The
 * last row and column duplicate the first after wrapping (node 24 is node -6). The populated cells are -6..23.
 * Negative indices appear only in ids outside the original core (for example J--2-3).
 *
 *   Streets   H-i-j runs east from N(i, j) to N(i + 1, j). V-i-j runs north from N(i, j) to N(i, j + 1).
 *   Highways  The north-south highway is column V-HIGHWAY_COLUMN-*, the full length of the grid. The east-west highway
 *             is row H-*-HIGHWAY_ROW, the full width. They meet at the interchange J-HIGHWAY_COLUMN-HIGHWAY_ROW.
 *   Cells     Cell C(i, j) is the block between nodes (i..i+1, j..j+1).
 *   Edges     Nodes on the grid edge lack the arms that would leave the grid, so the edge is a closed barrier.
 *   Chunks    World streaming uses 400 m chunks (2 x 2 cells). Chunk (kx, kz) owns cells i in [2kx, 2kx + 1]. See
 *             src/world/streaming/chunkGrid.ts.
 */

export const CITY_ID = 'city';
export const CITY_NODE_SPACING_METERS = 200;
/** Original core: nodes 0..4, cells 0..3. The populated grid extends beyond it. */
const CITY_CORE_NODE_MAX = 4;
/** Populated grid, inclusive node index range. */
export const CITY_NODE_INDEX_MIN: number = WORLD_WRAP_CONFIG.firstNodeIndex;
export const CITY_NODE_INDEX_MAX: number = WORLD_WRAP_CONFIG.firstNodeIndex + WORLD_WRAP_CONFIG.periodNodes;
/** Cell index range, inclusive. A cell's lower-left node is (i, j). */
export const CITY_CELL_INDEX_MIN = CITY_NODE_INDEX_MIN;
export const CITY_CELL_INDEX_MAX = CITY_NODE_INDEX_MAX - 1;
/** Highway column index: streets V-HIGHWAY_COLUMN-j are the north-south highway. */
export const CITY_HIGHWAY_COLUMN = 4;
/** Highway row index: streets H-i-HIGHWAY_ROW are the east-west highway. */
export const CITY_HIGHWAY_ROW = 6;
/**
 * Division 3 highway row: east-west streets H-i-15 are the Highway Collective road. Row 15 lies outside the residential
 * ring (rows -2..5), so every cell it crosses is countryside (the 6 km growth). It is a highway for speed and type only.
 */
export const CITY_DIVISION3_HIGHWAY_ROW = 15;
export const CITY_STREET_SPEED_MPS = 14;
export const CITY_HIGHWAY_SPEED_MPS = 30;

export type DistrictId = 'downtown' | 'industrial' | 'residential' | 'commercial' | 'countryside' | 'hillside';

export const DISTRICT_LABELS: Record<DistrictId, string> = {
  downtown: 'Downtown',
  industrial: 'Industrial',
  residential: 'Residential',
  commercial: 'Commercial',
  countryside: 'Countryside',
  hillside: 'Hillside',
};

/** Tint used by the minimap and the district ground. Original palette. Not tied to any real place. */
export const DISTRICT_TINTS: Record<DistrictId, string> = {
  downtown: '#5b7cfa',
  industrial: '#b07c4a',
  residential: '#4fae6b',
  commercial: '#c85fb6',
  countryside: '#8fb35a',
  hillside: '#a08c5c',
};

/**
 * District of each core cell. Indexed [j][i] with i, j in 0..3 (the original core), j from the south. Column 3 is next
 * to the highway.
 */
export const CITY_CELL_DISTRICTS: readonly (readonly DistrictId[])[] = [
  ['residential', 'industrial', 'industrial', 'industrial'],
  ['residential', 'downtown', 'downtown', 'industrial'],
  ['residential', 'downtown', 'downtown', 'commercial'],
  ['residential', 'commercial', 'commercial', 'commercial'],
];

/**
 * The hillside district: six cell columns, 6 to 11, in rows -4..9. The mountain is well inside the loop (its seam at
 * node 24 is in flat countryside), so it does not cross the seam. It replaces countryside cells only. The residential
 * ring (-2..5) and the core are unchanged. Each hillside cell i spans nodes i and i + 1.
 */
export const HILLSIDE_CELL_COLUMNS: readonly number[] = [6, 7, 8, 9, 10, 11];
/** The hillside's rows (cell j index), inclusive. Outside them the countryside is flat. */
export const HILLSIDE_CELL_ROWS: readonly [number, number] = [-4, 9];
/**
 * The hillside's first node, along x. Its six cells cover the nodes from this one to this one plus the width. The two
 * ends of that arc are flat: they sit next to the residential ring (node 6 by cell 5, node -2 by cell -2), so the
 * ring's houses stand on flat ground. Node indices along the arc wrap, so the seam falls inside the mountain.
 */
export const HILLSIDE_FIRST_NODE = 6;
export const HILLSIDE_WIDTH_CELLS = 6;
/** Height of the mountain's peak, metres. A street is 179.6 m long between junction pads, so each side climbs about 3 percent. */
export const HILLSIDE_PEAK_METERS = 12;
/** The row (j index) where the mountain peaks. Its along-strip profile repeats every period. */
export const HILLSIDE_PEAK_ROW = 2;

/**
 * Height of node (i, j) in metres. The mountain is a product of two profiles. Across the strip (the node index along the
 * arc, from HILLSIDE_FIRST_NODE to HILLSIDE_FIRST_NODE + HILLSIDE_WIDTH_CELLS) a half sine rises from zero to a crest in
 * the middle and falls to zero at the far end. Along the strip (the row j) a cosine peaks at HILLSIDE_PEAK_ROW and falls
 * to zero half a period away. Both profiles repeat with the period, so node -4 and node 10 are the same height.
 */
/** The mountain's vertical profile: a cosine with this period, in nodes, which is the 2.8 km city's period. */
const MOUNTAIN_PERIOD_NODES = 14;
const MOUNTAIN_HALF_PERIOD_NODES = MOUNTAIN_PERIOD_NODES / 2;

/** Height of node (i, j), metres: the mountain profile, raised over the tunnel by the tunnel ridge and by the deck. */
export function nodeHeightMeters(i: number, j: number): number {
  return Math.max(mountainProfileMeters(i, j), tunnelRidgeMeters(i, j), mountainDeckNodeMeters(i, j));
}

/** Height the mountain road's deck needs at node (i, j), metres: the clearance at the deck's nodes, otherwise zero. */
function mountainDeckNodeMeters(i: number, j: number): number {
  return isTunnelInteriorNode(i, j) ? TUNNEL_DECK_CLEARANCE_METERS : 0;
}

function mountainProfileMeters(i: number, j: number): number {
  const period = WORLD_WRAP_CONFIG.periodNodes;
  // Position of node i along the hillside arc. The arc does not cross the seam (the lattice is 30 nodes), so no wrap is needed
  // for the arc; any node outside it, including the wrapped nodes -4 and -3, is flat.
  const along = (((i - HILLSIDE_FIRST_NODE) % period) + period) % period;
  // The two ends of the arc are exactly flat. sin(pi) is not exactly zero in floating point, so test the ends directly.
  if (along <= 0 || along >= HILLSIDE_WIDTH_CELLS) return 0;
  const across = Math.sin((Math.PI * along) / HILLSIDE_WIDTH_CELLS);
  // The mountain's own vertical profile has a 14-node period, unchanged from the 2.8 km city, and does not repeat: rows
  // more than half a period from the peak are flat. Rows -4..9 get exactly the heights they had before the growth.
  const d = j - HILLSIDE_PEAK_ROW;
  const down = Math.abs(d) < MOUNTAIN_HALF_PERIOD_NODES ? (1 + Math.cos((2 * Math.PI * d) / MOUNTAIN_PERIOD_NODES)) / 2 : 0;
  return HILLSIDE_PEAK_METERS * across * down;
}

/** A hillside cell is in the mountain's centre when its average height is at least this share of the peak. */
const MOUNTAIN_CENTRE_HEIGHT_FRACTION = 0.65;

/**
 * True for a hillside cell in the mountain's centre: the ridge where the forest is densest. Heights come from the same
 * function as the terrain, so the centre follows the layout data, not a hard-coded list of cells.
 */
export function isMountainCentreCell(i: number, j: number): boolean {
  if (districtOfCell(i, j) !== 'hillside') return false;
  const average = (nodeHeightMeters(i, j) + nodeHeightMeters(i + 1, j) + nodeHeightMeters(i, j + 1) + nodeHeightMeters(i + 1, j + 1)) / 4;
  return average >= MOUNTAIN_CENTRE_HEIGHT_FRACTION * HILLSIDE_PEAK_METERS;
}

/**
 * Dirt roads (Division 2). On the mountain, every second street row is dirt: a street in a hillside column with an even
 * row index. The highway row stays asphalt. Used for both the east-west street H-i-j and the north-south street V-i-j.
 */
export function isDirtStreet(i: number, j: number): boolean {
  return HILLSIDE_CELL_COLUMNS.includes(i) && inHillsideRows(j) && j % 2 === 0 && j !== CITY_HIGHWAY_ROW;
}

/**
 * The tunnel: the highway row (CITY_HIGHWAY_ROW) runs under the mountain between its two portal nodes, which are flat.
 * Streets H-i-row for i from TUNNEL_FIRST_NODE up to TUNNEL_LAST_NODE (exclusive) are in the tunnel. The road floor is
 * at TUNNEL_FLOOR_METERS, and the mountain over the bore rises to TUNNEL_CREST_METERS (terrain only; roads keep the
 * floor). The portal cross streets are not built (isTunnelPortalStreet), so no junction stands at the mouth.
 *
 * The mountain road. A city road runs on the mountain directly above the tunnel: the deck (H-i-row-M, see
 * isMountainDeckStreet). Its nodes stand TUNNEL_DECK_CLEARANCE_METERS or higher, clear of the bore's crown. The deck has
 * its own junction pads (J-i-row-M, see isTunnelInteriorNode), and the north-south streets at those nodes are built, so
 * the deck meets the mountain's street grid at intersections. The deck is not reached from the portal by a straight ramp:
 * the grade limit and the bore's crown make that impossible on this grid. It is reached from the plain by the streets one
 * row north and south of the tunnel (H-6-row-1 and H-11-row-1, see the mountain ramp test).
 */
export const TUNNEL_FIRST_NODE: number = HILLSIDE_FIRST_NODE;
export const TUNNEL_LAST_NODE: number = HILLSIDE_FIRST_NODE + HILLSIDE_WIDTH_CELLS;
export const TUNNEL_FLOOR_METERS = 0;
/**
 * Height of the mountain surface over the tunnel floor, metres, at the middle of the tunnel. The bore's crown is about
 * 15.5 m up (TUNNEL_BORE_RADIUS_METERS, the highway's wider bore), so the rock over it is about 11.5 m thick. The mountain
 * stays above the bore's wall at the sides too. The cross streets over the tunnel run on this surface, so they are roads
 * on the mountain and not inside it.
 */
export const TUNNEL_CREST_METERS = 27;
/**
 * Height of the mountain road (the deck) over the tunnel floor at its nodes, metres. The bore's crown is about 15.5 m up
 * (TUNNEL_BORE_RADIUS_METERS in tunnelBore.ts), so the deck stands 3 m above it. A test checks it against the bore radius.
 */
export const TUNNEL_DECK_CLEARANCE_METERS = 18.5;
/** Rows either side of the highway row over which the tunnel ridge falls to zero (rows 4 to 8 are raised; 3 and 9 are not). */
const TUNNEL_RIDGE_HALF_ROWS = 3;

/** The ridge across the tunnel: zero at the portals, half one node in, and full from two nodes in. */
function tunnelRidgeAcross(i: number): number {
  const distance = Math.min(i - TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE - i);
  if (distance <= 0) return 0;
  if (distance === 1) return 0.5;
  return 1;
}

/** The ridge along the tunnel's rows: a cosine that falls to zero TUNNEL_RIDGE_HALF_ROWS rows from the highway row. */
function tunnelRidgeDown(j: number): number {
  const distance = Math.abs(j - CITY_HIGHWAY_ROW);
  if (distance >= TUNNEL_RIDGE_HALF_ROWS) return 0;
  return Math.cos((Math.PI * distance) / (2 * TUNNEL_RIDGE_HALF_ROWS));
}

/**
 * The mountain raised over the tunnel, metres. Zero at the portals and outside the tunnel's rows. The steepest step is
 * up from the portal, about 6 percent along a street, so the streets on the mountain keep the 8 percent limit.
 */
export function tunnelRidgeMeters(i: number, j: number): number {
  return TUNNEL_CREST_METERS * tunnelRidgeAcross(i) * tunnelRidgeDown(j);
}

/**
 * True for a street of the mountain road (the deck) above the tunnel: H-i-row-M, from interior node i to i + 1. The deck
 * runs over the tunnel from its first interior node to its last, so its streets are i = TUNNEL_FIRST_NODE + 1 up to
 * TUNNEL_LAST_NODE - 2. Its end nodes are interior nodes, so the deck is one street shorter than the tunnel at each end.
 */
export function isMountainDeckStreet(i: number, j: number): boolean {
  return j === CITY_HIGHWAY_ROW && i >= TUNNEL_FIRST_NODE + 1 && i <= TUNNEL_LAST_NODE - 2;
}

/**
 * The north ramp off the deck: V-7-5, from the mountain pad at row 5 up to the deck's west end at node 7. Its height bulges
 * up by RAMP_BULGE_METERS at its middle, so the street stands on fill above the mountain's natural slope (an embankment).
 * The street is about 180 m long, so the bulge's steepest slope (pi times the bulge over the length) adds about 3.5 percent to
 * the straight rise of about 3.8 percent: about 7.3 percent in all, under the 8 percent limit.
 */
export const RAMP_BULGE_METERS = 2.0;

/**
 * The side of the north ramp (V-7-5) that gets a terrace: +1 is east. The mountain stands above the ramp on the east, so
 * without a terrace the ramp is cut into the slope there. The terrace drops the ground to a shelf below the road (see
 * TERRACE_DROP_METERS in hillsideGround.ts). The west side is left to the embankment's own fill.
 */
export const DECK_RAMP_TERRACE_SIDE: 1 | -1 = 1;

/** True for the north ramp off the deck, V-7-5 (north of the deck's west end). */
export function isDeckRampStreet(i: number, j: number): boolean {
  return i === 7 && j === CITY_HIGHWAY_ROW - 1;
}

/**
 * Height of the deck ramp at distance s along its street, metres: the straight rise from the row-5 node to the deck node,
 * plus the bulge. It is the node height at each end (s = 0 and s = length), so the ramp joins its pads at their heights.
 */
export function deckRampHeightMeters(i: number, j: number, s: number, length: number): number {
  const y0 = nodeHeightMeters(i, j);
  const y1 = nodeHeightMeters(i, j + 1);
  const t = length > 0 ? Math.min(1, Math.max(0, s / length)) : 0;
  return y0 + (y1 - y0) * t + RAMP_BULGE_METERS * Math.sin(Math.PI * t);
}

/** True for a highway street H-i-CITY_HIGHWAY_ROW that runs in the tunnel. */
export function isTunnelStreet(i: number, j: number): boolean {
  return j === CITY_HIGHWAY_ROW && i >= TUNNEL_FIRST_NODE && i < TUNNEL_LAST_NODE;
}

/**
 * True for a north-south street at a tunnel portal: the streets on the highway row either side of the mouth, at the
 * portal's column. They are not built, so no junction stands at the mouth. The highway row keeps running into the tunnel.
 */
export function isTunnelPortalStreet(orientation: 'H' | 'V', i: number, j: number): boolean {
  return orientation === 'V' && (i === TUNNEL_FIRST_NODE || i === TUNNEL_LAST_NODE) && (j === CITY_HIGHWAY_ROW - 1 || j === CITY_HIGHWAY_ROW);
}

/**
 * True for an interior node of the tunnel: the nodes strictly between the two portals. Each has two pads. The tunnel's pad
 * (J-i-row-H) is the tunnel road's, at the floor and underground. The mountain pad (J-i-row-M) is the deck's, at the deck
 * height, and the north-south streets meet it. The two pads share no connection, as an overpass's do.
 */
export function isTunnelInteriorNode(i: number, j: number): boolean {
  return j === CITY_HIGHWAY_ROW && i > TUNNEL_FIRST_NODE && i < TUNNEL_LAST_NODE;
}

/*
 * The overpass (Division 3): the highway (row CITY_DIVISION3_HIGHWAY_ROW, countryside) crosses the north-south street at
 * node OVERPASS_NODE on a deck above it. The highway rides OVERPASS_DECK_METERS over that node, and its streets on either
 * side ramp up to it and back down. The cross street stays at its natural height underneath. The node is split into two
 * pads, as an underpass is (cityNetwork.ts): the highway's pad (east and west ports) at the deck, and the cross street's
 * pad (north and south ports) at its own height. No connection joins them, so the two roads do not share lanes.
 */
export const OVERPASS_NODE = 4;
export const OVERPASS_DECK_METERS = 6;

export function isOverpassNode(i: number, j: number): boolean {
  return j === CITY_DIVISION3_HIGHWAY_ROW && i === OVERPASS_NODE;
}

/** Height of the highway at node (i, j): the deck over an overpass, otherwise the node's own height. */
export function highwayNodeHeightMeters(i: number, j: number): number {
  return isOverpassNode(i, j) ? OVERPASS_DECK_METERS : nodeHeightMeters(i, j);
}

/**
 * Height of the terrain at node (i, j), metres. The same as nodeHeightMeters. The ground and the roads on it are read
 * from one height per node, so a road on the mountain sits on the ground and does not cut a hole in it. The tunnel
 * floor is not read here: the tunnel is underground.
 */
export function terrainNodeHeightMeters(i: number, j: number): number {
  return nodeHeightMeters(i, j);
}

function inHillsideRows(j: number): boolean {
  return j >= HILLSIDE_CELL_ROWS[0] && j <= HILLSIDE_CELL_ROWS[1];
}

/** Width, in cells, of the residential ring around the core. Cells beyond it are countryside. */
const CITY_RESIDENTIAL_RING_CELLS = 2;

interface CityLandmark {
  id: string;
  label: string;
  district: DistrictId;
  position: Vec3;
  kind: 'tower' | 'crane' | 'water-tower' | 'mall';
}

/** Landmarks sit at cell centres. Buildings in the same cell are placed around them, never on them. */
export const CITY_LANDMARKS: readonly CityLandmark[] = [
  { id: 'veldmoor-tower', label: 'Veldmoor Tower', district: 'downtown', position: { x: 100, y: 0, z: 100 }, kind: 'tower' },
  { id: 'quay-cranes', label: 'Quay Cranes', district: 'industrial', position: { x: 100, y: 0, z: -300 }, kind: 'crane' },
  { id: 'hillside-water-tower', label: 'Hillside Water Tower', district: 'residential', position: { x: -300, y: 0, z: -100 }, kind: 'water-tower' },
  { id: 'northgate-mall', label: 'Northgate Mall', district: 'commercial', position: { x: 300, y: 0, z: 300 }, kind: 'mall' },
];

/** Spawn: inner right lane of the eastbound street H-1-2 (in the downtown), facing east (yaw +90 degrees). */
export const CITY_SPAWN = { position: { x: -100, y: 0, z: -1.8 }, yawRadians: Math.PI / 2 } as const;

/**
 * Explicit DEV reset pose (Part 5). The eastbound inner lane of H-2-2, the centre street between the centre junction
 * J-2-2 and J-3-2. Used only by the DEV reset action. It is not used by normal reset (R), which returns to CITY_SPAWN.
 */
export const CITY_DEV_RESET = { position: { x: 100, y: 0, z: -1.8 }, yawRadians: Math.PI / 2 } as const;

export function nodeX(i: number): number {
  return (i - 2) * CITY_NODE_SPACING_METERS;
}

export function nodeZ(j: number): number {
  return (j - 2) * CITY_NODE_SPACING_METERS;
}

/*
 * Service road. A drivable east-west road south of the highway pad, between the two north-south streets at nodes
 * SERVICE_WEST_NODE and SERVICE_EAST_NODE. Each of those streets is split at the service road: its lower part ends at a
 * three-arm junction, and a short stub joins that junction to the highway pad. Finite city only.
 */
export const SERVICE_WEST_NODE = 10;
export const SERVICE_EAST_NODE = 11;
/** Row of the cells just south of the highway pad: the streets that the service road splits end at node row SERVICE_BLOCK_ROW + 1. */
export const SERVICE_BLOCK_ROW = CITY_DIVISION3_HIGHWAY_ROW - 1;
/** Length of the stub from each service junction to the highway pad, metres. */
export const SERVICE_STUB_METERS = 10;

/*
 * Road profiles by place. A highway street has the highway profile (more lanes). A plain node has one pad, which is the highway's
 * when the node lies on a highway row or column. A split node (tunnel or overpass) has two pads, one per street type.
 */
export function isHighwayRow(j: number): boolean {
  return j === CITY_HIGHWAY_ROW || j === CITY_DIVISION3_HIGHWAY_ROW;
}

export function isHighwayColumn(i: number): boolean {
  return i === CITY_HIGHWAY_COLUMN;
}

/** Profile of the street leaving node (i, j) east (H) or north (V): the highway's on a highway, the city's otherwise. */
export function streetProfileOf(orientation: 'H' | 'V', i: number, j: number): RoadProfile {
  const highway = orientation === 'H' ? isHighwayRow(j) : isHighwayColumn(i);
  return highway ? HIGHWAY_PROFILE : NETWORK_PROFILE;
}

/** Profile of the street on an arm of node (i, j): east and west are H streets, north and south are V streets. */
export function armStreetProfile(i: number, j: number, arm: JunctionArm): RoadProfile {
  if (arm === 'east') return streetProfileOf('H', i, j);
  if (arm === 'west') return streetProfileOf('H', i - 1, j);
  if (arm === 'north') return streetProfileOf('V', i, j);
  return streetProfileOf('V', i, j - 1);
}

/**
 * Profile of the pad an arm meets at node (i, j). A split node (tunnel or overpass) has two pads: the highway's pad (east and
 * west arms) and the cross street's pad (north and south). A plain node has one pad, the highway's when the node lies on a
 * highway row or column, so a city street meeting a highway pad ends at the highway pad's edge.
 */
export function padProfileAt(i: number, j: number, arm: JunctionArm): RoadProfile {
  if (isTunnelInteriorNode(i, j) || isOverpassNode(i, j)) {
    return arm === 'east' || arm === 'west' ? streetProfileOf('H', i, j) : streetProfileOf('V', i, j);
  }
  return isHighwayRow(j) || isHighwayColumn(i) ? HIGHWAY_PROFILE : NETWORK_PROFILE;
}

/**
 * Centreline z of the service road and of both service junctions. The stub runs from the junction's north port (a city
 * pad) to the highway pad's south edge, which is a highway half-width south of the highway's centreline.
 */
export function serviceRoadZ(): number {
  return nodeZ(CITY_DIVISION3_HIGHWAY_ROW) - HIGHWAY_BOUNDARY_HALF_WIDTH_METERS - NETWORK_BOUNDARY_HALF_WIDTH_METERS - SERVICE_STUB_METERS;
}

/** Height of the service junction at node i, interpolated along the street between rows SERVICE_BLOCK_ROW and the highway row. */
export function serviceJunctionHeightMeters(i: number, heightAtNode: (i: number, j: number) => number): number {
  const z0 = nodeZ(SERVICE_BLOCK_ROW);
  const z1 = nodeZ(CITY_DIVISION3_HIGHWAY_ROW);
  const t = (serviceRoadZ() - z0) / (z1 - z0);
  const h0 = heightAtNode(i, SERVICE_BLOCK_ROW);
  const h1 = heightAtNode(i, CITY_DIVISION3_HIGHWAY_ROW);
  return h0 + (h1 - h0) * t;
}

/** Centre of cell (i, j), between nodes (i, j) and (i + 1, j + 1). */
export function cellCentre(i: number, j: number): { x: number; z: number } {
  return { x: (i - 1.5) * CITY_NODE_SPACING_METERS, z: (j - 1.5) * CITY_NODE_SPACING_METERS };
}

/** Whether a cell lies in the original 4 x 4 core (cells 0..3). */
function isCoreCell(i: number, j: number): boolean {
  return i >= 0 && j >= 0 && i <= CITY_CORE_NODE_MAX - 1 && j <= CITY_CORE_NODE_MAX - 1;
}

/** The industrial block starts this many rows north of the mountain's peak cell (column HILLSIDE_FIRST_NODE + half the width). */
const INDUSTRIAL_ROWS_ABOVE_PEAK = 8;

/**
 * Districts added to the countryside, as lists of cells (i, j). The industrial block is a 2 x 2 block whose lower-left
 * cell is 8 rows north of the mountain's peak cell (9, 2). The four residential communities are 2 x 2 blocks in open
 * countryside, away from the highway rows, the mountain, and the farm fields.
 */
const EXTRA_DISTRICT_BLOCKS: ReadonlyArray<{ readonly district: DistrictId; readonly lowerLeft: readonly [number, number] }> = [
  { district: 'industrial', lowerLeft: [HILLSIDE_FIRST_NODE + HILLSIDE_WIDTH_CELLS / 2, HILLSIDE_PEAK_ROW + INDUSTRIAL_ROWS_ABOVE_PEAK] },
  { district: 'residential', lowerLeft: [-6, 18] },
  { district: 'residential', lowerLeft: [14, 18] },
  { district: 'residential', lowerLeft: [-6, 22] },
  { district: 'residential', lowerLeft: [20, 18] },
];
const EXTRA_DISTRICT_BLOCK_CELLS = 2;

function extraDistrictOfCell(i: number, j: number): DistrictId | null {
  for (const block of EXTRA_DISTRICT_BLOCKS) {
    const [i0, j0] = block.lowerLeft;
    if (i >= i0 && i < i0 + EXTRA_DISTRICT_BLOCK_CELLS && j >= j0 && j < j0 + EXTRA_DISTRICT_BLOCK_CELLS) return block.district;
  }
  return null;
}

/**
 * District of cell (i, j). Core cells use the table. Ring cells within CITY_RESIDENTIAL_RING_CELLS of the core are
 * residential. The extra blocks (industrial and residential communities) are named in EXTRA_DISTRICT_BLOCKS. All other
 * populated cells are countryside.
 */
export function districtOfCell(i: number, j: number): DistrictId {
  if (HILLSIDE_CELL_COLUMNS.includes(i) && inHillsideRows(j) && isPopulatedCell(i, j)) return 'hillside';
  if (isCoreCell(i, j)) {
    const row = CITY_CELL_DISTRICTS[j];
    const district = row?.[i];
    if (!district) throw new Error(`No district for cell ${i},${j}`);
    return district;
  }
  const extra = extraDistrictOfCell(i, j);
  if (extra !== null) return extra;
  const ring = CITY_RESIDENTIAL_RING_CELLS;
  const inside =
    i >= -ring && j >= -ring && i <= CITY_CORE_NODE_MAX - 1 + ring && j <= CITY_CORE_NODE_MAX - 1 + ring;
  const inPopulated = i >= CITY_CELL_INDEX_MIN && i <= CITY_CELL_INDEX_MAX && j >= CITY_CELL_INDEX_MIN && j <= CITY_CELL_INDEX_MAX;
  if (!inPopulated) throw new Error(`Cell ${i},${j} is outside the populated grid`);
  return inside ? 'residential' : 'countryside';
}

/** Whether a cell lies in the populated grid. */
function isPopulatedCell(i: number, j: number): boolean {
  return i >= CITY_CELL_INDEX_MIN && i <= CITY_CELL_INDEX_MAX && j >= CITY_CELL_INDEX_MIN && j <= CITY_CELL_INDEX_MAX;
}

/** Whether a node exists on the populated grid. */
export function nodeExists(i: number, j: number): boolean {
  return i >= CITY_NODE_INDEX_MIN && j >= CITY_NODE_INDEX_MIN && i <= CITY_NODE_INDEX_MAX && j <= CITY_NODE_INDEX_MAX;
}
