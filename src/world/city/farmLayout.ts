import { NETWORK_PROFILE } from '../roadBuilders';
import {
  CITY_CELL_INDEX_MAX,
  CITY_CELL_INDEX_MIN,
  CITY_DIVISION3_HIGHWAY_ROW,
  CITY_HIGHWAY_COLUMN,
  CITY_HIGHWAY_ROW,
  districtOfCell,
  nodeX,
  nodeZ,
} from './cityLayout';
import { POND_FOOT_RADIUS_M, POND_SITES } from './pondLayout';

/*
 * Farms in the countryside (Division 3 growth). A field is a block of 2 x 2 cells (four cells), with a barn in its middle.
 *
 * Streets. Inside a field, only one street is built: the dirt access road. It runs north from the barn to the field's
 * north edge street. The other three streets that meet the middle node are not built, so the field is closed to traffic.
 * The field's own edge streets stay as they are. Index names follow cityLayout.ts:
 *   field origin (i0, j0) is the field's lower-left node; the field's nodes run i0..i0+2 and j0..j0+2.
 *   Middle node  C = (i0 + 1, j0 + 1). The barn stands here.
 *   Blocked      H-i0-(j0+1), H-(i0+1)-(j0+1), V-(i0+1)-j0 (the three other arms of C).
 *   Access road  V-(i0+1)-(j0+1): from C north to the north-edge node (i0+1, j0+2). It is dirt, and its south end is a
 *                terminal port at the barn's north wall (the south end, C.z + half), so no junction is built at C.
 *
 * Origins sit on even node indices, so each field lies in one 400 m streaming chunk (chunk (kx, kz) owns cells 2kx and
 * 2kx + 1). A field is placed only where all four of its cells are countryside, and where no highway or the pond lies in
 * it. Residential, core, and hillside cells are never used.
 *
 * Pure data and functions: no Three.js, no randomness.
 */

/** Cells along each side of a field. A field holds FIELD_SIZE_CELLS squared cells (four). */
export const FIELD_SIZE_CELLS = 2;
/** Spacing of candidate field origins, in cells. Even, so every field starts on an even index. */
const FIELD_LATTICE_STEP_CELLS = 4;
/** Lowest and highest origin index tried. A field is kept only if its four cells are countryside. */
const FIELD_ORIGIN_MIN = -4;
const FIELD_ORIGIN_MAX = 20;

/**
 * Gap, metres, between the access road's terminal end and the barn's north wall. The road runs north from the barn, so the
 * wall stands this far south of the road end. It must clear the scenery gap (SCENERY_GAP_M, 3 m) from the drivable boundary.
 */
export const BARN_SETBACK_M = 3.5;

/** Barn dimensions, metres. The ridge runs north-south, so the gable ends face the access road. */
export const BARN_WIDTH_M = 12;
export const BARN_DEPTH_M = 16;
export const BARN_WALL_M = 6;
export const BARN_RIDGE_M = 10;

export interface FieldOrigin {
  i0: number;
  j0: number;
}

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Distance, metres, from a node centre to the road's own edge: the boundary half-width. */
function boundaryHalf(): number {
  return NETWORK_PROFILE.boundaryHalfWidthMeters;
}

/** Whether a field with origin (i0, j0) may be built. */
function isValidOrigin(i0: number, j0: number): boolean {
  // Node indices of the field's outer corners. The cells run from i0 to i0 + FIELD_SIZE_CELLS - 1.
  const iMax = i0 + FIELD_SIZE_CELLS;
  const jMax = j0 + FIELD_SIZE_CELLS;
  // All four cells in the populated grid, and all of them countryside (districtOfCell throws outside the grid).
  if (i0 < CITY_CELL_INDEX_MIN || j0 < CITY_CELL_INDEX_MIN) return false;
  if (iMax - 1 > CITY_CELL_INDEX_MAX || jMax - 1 > CITY_CELL_INDEX_MAX) return false;
  for (let j = j0; j < jMax; j += 1) {
    for (let i = i0; i < iMax; i += 1) {
      if (districtOfCell(i, j) !== 'countryside') return false;
    }
  }
  // No highway street lies inside the field: its nodes avoid the highway column and the two highway rows.
  for (let i = i0; i <= iMax; i += 1) {
    if (i === CITY_HIGHWAY_COLUMN) return false;
  }
  for (let j = j0; j <= jMax; j += 1) {
    if (j === CITY_HIGHWAY_ROW || j === CITY_DIVISION3_HIGHWAY_ROW) return false;
  }
  // The pond's footprint (plus a margin) does not reach the field.
  const field = fieldRect(i0, j0);
  const reach = POND_FOOT_RADIUS_M + 10;
  for (const site of POND_SITES) {
    const nearestX = Math.min(Math.max(site.x, field.x0), field.x1);
    const nearestZ = Math.min(Math.max(site.z, field.z0), field.z1);
    if (Math.hypot(site.x - nearestX, site.z - nearestZ) < reach) return false;
  }
  return true;
}

/** The field's rectangle between its outer nodes (the centre lines of its edge streets). */
function fieldRect(i0: number, j0: number): Rect {
  return { x0: nodeX(i0), x1: nodeX(i0 + FIELD_SIZE_CELLS), z0: nodeZ(j0), z1: nodeZ(j0 + FIELD_SIZE_CELLS) };
}

/**
 * Origins left out on purpose. (20, 0) would close H-21-1, the Seam Sprint's start and marker (raceEvents.ts), so the
 * race would have no street to start on. Race streets are kept open: raceRoutesKeepTheirStreets.test.ts checks every
 * race lane against the farm streets.
 */
const FIELD_EXCLUDED_ORIGINS: readonly FieldOrigin[] = [{ i0: 20, j0: 0 }];

function isExcluded(i0: number, j0: number): boolean {
  return FIELD_EXCLUDED_ORIGINS.some((origin) => origin.i0 === i0 && origin.j0 === j0);
}

/**
 * Seed for the random choice of which valid blocks get a barn and a hay field. Fixed, so the map is the same on every
 * load and a race that names a barn finds it there.
 */
const FARM_SEED = 0x5eedf00d;
/** Share of the valid blocks that get a barn and a hay field. The others stay open countryside (plain streets). */
const FIELD_KEEP_SHARE = 0.6;

/** A seeded pseudo-random generator (mulberry32): the same seed gives the same numbers on every machine. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeOrigins(): FieldOrigin[] {
  const valid: FieldOrigin[] = [];
  for (let j0 = FIELD_ORIGIN_MIN; j0 <= FIELD_ORIGIN_MAX; j0 += FIELD_LATTICE_STEP_CELLS) {
    for (let i0 = FIELD_ORIGIN_MIN; i0 <= FIELD_ORIGIN_MAX; i0 += FIELD_LATTICE_STEP_CELLS) {
      if (!isExcluded(i0, j0) && isValidOrigin(i0, j0)) valid.push({ i0, j0 });
    }
  }
  // Keep a seeded share of the valid blocks, in their fixed order, so the same blocks are kept on every load.
  const random = seededRandom(FARM_SEED);
  return valid.filter(() => random() < FIELD_KEEP_SHARE);
}

let cachedOrigins: FieldOrigin[] | null = null;

/** Every field in the populated grid, in a fixed order (by row, then column). */
export function fieldOrigins(): readonly FieldOrigin[] {
  if (!cachedOrigins) cachedOrigins = computeOrigins();
  return cachedOrigins;
}

/** The field (origin) that a cell belongs to, or null when the cell is not in a field. */
export function fieldOfCell(i: number, j: number): FieldOrigin | null {
  for (const origin of fieldOrigins()) {
    if (i >= origin.i0 && i < origin.i0 + FIELD_SIZE_CELLS && j >= origin.j0 && j < origin.j0 + FIELD_SIZE_CELLS) return origin;
  }
  return null;
}

/** Middle node of a field: where its barn stands. */
export function fieldCentre(origin: FieldOrigin): { x: number; z: number } {
  return { x: nodeX(origin.i0 + 1), z: nodeZ(origin.j0 + 1) };
}

/** True for a street inside a field that is not built: the three arms of the middle node other than the access road. */
export function isFieldBlockedStreet(orientation: 'H' | 'V', i: number, j: number): boolean {
  for (const origin of fieldOrigins()) {
    const { i0, j0 } = origin;
    if (orientation === 'H') {
      if (j === j0 + 1 && (i === i0 || i === i0 + 1)) return true;
    } else if (i === i0 + 1 && j === j0) {
      return true;
    }
  }
  return false;
}

/** True for the dirt access road of a field: V-(i0+1)-(j0+1), from the barn's middle node north to the field's north edge. */
export function isFarmAccessStreet(orientation: 'H' | 'V', i: number, j: number): boolean {
  if (orientation !== 'V') return false;
  return fieldOrigins().some((origin) => i === origin.i0 + 1 && j === origin.j0 + 1);
}

/** Start of the access road (its terminal end) on the middle node: the barn's north wall. */
export function fieldAccessEndZ(origin: FieldOrigin): number {
  return nodeZ(origin.j0 + 1) + boundaryHalf();
}

/** The barn's footprint: its north wall is just south of the access road's terminal end (BARN_SETBACK_M), outside the road. */
export function barnFootprint(origin: FieldOrigin): Rect {
  const c = fieldCentre(origin);
  const north = fieldAccessEndZ(origin) - BARN_SETBACK_M;
  return { x0: c.x - BARN_WIDTH_M / 2, x1: c.x + BARN_WIDTH_M / 2, z0: north - BARN_DEPTH_M, z1: north };
}

/**
 * The hay area of a field: its four cells, inside the edge streets' boundary, minus a band along the access road so the
 * dirt road stays clear of the crop.
 */
export function fieldHayRect(origin: FieldOrigin): Rect {
  const r = fieldRect(origin.i0, origin.j0);
  const half = boundaryHalf();
  return { x0: r.x0 + half, x1: r.x1 - half, z0: r.z0 + half, z1: r.z1 - half };
}

/** Half-width of the band kept clear of hay on each side of the access road, metres. */
export function fieldAccessBandHalfM(): number {
  return boundaryHalf() + 0.5;
}

/** Every field's rectangle, for the map (the field's own four cells, not the inset hay area). */
export function fieldCellsRect(origin: FieldOrigin): Rect {
  return fieldRect(origin.i0, origin.j0);
}
