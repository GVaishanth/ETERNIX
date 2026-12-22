/*
 * The ponds (Division 3). Sunken ponds in the countryside, beside the Division 3 highway and in the open blocks. The bed
 * is below ground level, the sloping banks rise to the rim at ground level, and the water lies in the basin below the rim.
 *
 * How it is seen: the loop ground is a plane at ground level, so the basin would be hidden under it. The ground is masked
 * over each pond's rim with the stencil buffer (PondHoleMask, in StreamedWorld.tsx), so the basin shows through. The mask
 * is drawn in the ponds' own chunks, which is where their bank and water are drawn.
 *
 * Where they are: the middle of a street block (POND_BLOCKS). A block is 200 m square, so its middle is 100 m from every
 * street line. The footprint reaches 72 m, so no street is ever in a pond. Every pond stays clear of the mountain, the
 * districts, and the farm fields (pond.test.ts and farmLayout.test.ts check this).
 */
import { CITY_NODE_SPACING_METERS, nodeX, nodeZ } from './cityLayout';

/** A street block (between nodes i and i + 1, and j and j + 1). The pond sits in its middle. */
export interface PondBlock {
  readonly i: number;
  readonly j: number;
}

/**
 * The street blocks that hold a pond. The first is the original Division 3 pond, beside the highway at row 15. The rest
 * are scattered in the open countryside, away from the mountain, the districts, and each other.
 */
export const POND_BLOCK_I = 16;
export const POND_BLOCK_J = 14;
export const POND_BLOCKS: readonly PondBlock[] = [
  { i: POND_BLOCK_I, j: POND_BLOCK_J },
  { i: 3, j: -5 },
  { i: -3, j: 10 },
  { i: 22, j: 10 },
  { i: 1, j: 22 },
  { i: 8, j: 18 },
  { i: -4, j: -6 },
  { i: 13, j: -6 },
];

const POND_BLOCK_HALF_METERS = CITY_NODE_SPACING_METERS / 2;

/** The centre of a pond, in metres. */
export interface PondSite {
  readonly i: number;
  readonly j: number;
  readonly x: number;
  readonly z: number;
}

/** Every pond's centre: the middle of its block. */
export const POND_SITES: readonly PondSite[] = POND_BLOCKS.map(({ i, j }) => ({
  i,
  j,
  x: nodeX(i) + POND_BLOCK_HALF_METERS,
  z: nodeZ(j) + POND_BLOCK_HALF_METERS,
}));

/** The original pond's centre (the first site). Kept for code that names one pond. */
export const POND_CENTRE_X: number = POND_SITES[0]!.x;
export const POND_CENTRE_Z: number = POND_SITES[0]!.z;

/** Bed: flat inside this radius, metres. */
const BED_RADIUS_M = 30;
/** The rim: the bank reaches the ground here, metres. The ground is masked inside this radius. */
export const POND_RIM_RADIUS_M = 60;
/** The footprint: beyond this the ground is the natural countryside (zero), metres. */
export const POND_FOOT_RADIUS_M = 72;
/** Stencil value the ponds' ground mask writes. The ground skips pixels that hold it (StreamedWorld, FollowingGround). */
export const POND_HOLE_STENCIL = 1;
/** Bed depth below ground, metres. */
export const POND_DEPTH_METERS = 4;
const BED_METERS = -POND_DEPTH_METERS;
/** Rim height, metres. The bank rises from the bed to the rim, which stands just below ground level. */
const BANK_METERS = -0.6;
/** Water surface, metres. Above the bed, below the rim. */
export const POND_WATER_METERS = -2;

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Ground height inside one pond's footprint, or null outside it. Continuous with the zero countryside at the footprint edge. */
function pondGroundAtSite(site: PondSite, x: number, z: number): number | null {
  const r = Math.hypot(x - site.x, z - site.z);
  if (r >= POND_FOOT_RADIUS_M) return null;
  if (r <= BED_RADIUS_M) return BED_METERS;
  if (r <= POND_RIM_RADIUS_M) return BED_METERS + (BANK_METERS - BED_METERS) * smoothstep(BED_RADIUS_M, POND_RIM_RADIUS_M, r);
  return BANK_METERS * (1 - smoothstep(POND_RIM_RADIUS_M, POND_FOOT_RADIUS_M, r));
}

/** Ground height inside any pond's footprint, or null outside every footprint. The footprints never overlap (pond.test.ts). */
export function pondGroundAt(x: number, z: number): number | null {
  for (const site of POND_SITES) {
    const height = pondGroundAtSite(site, x, z);
    if (height !== null) return height;
  }
  return null;
}

/** The pond whose footprint holds (x, z), or null. */
export function pondSiteAt(x: number, z: number): PondSite | null {
  for (const site of POND_SITES) {
    if (Math.hypot(x - site.x, z - site.z) < POND_FOOT_RADIUS_M) return site;
  }
  return null;
}

/** The radius at which the bank crosses the water surface: inside it, the water lies over the bed. Solved by bisection. */
function solveWaterRadius(): number {
  let lo = BED_RADIUS_M;
  let hi = POND_RIM_RADIUS_M;
  for (let k = 0; k < 60; k += 1) {
    const mid = (lo + hi) / 2;
    const ground = BED_METERS + (BANK_METERS - BED_METERS) * smoothstep(BED_RADIUS_M, POND_RIM_RADIUS_M, mid);
    if (ground < POND_WATER_METERS) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
export const POND_WATER_RADIUS_M: number = solveWaterRadius();
