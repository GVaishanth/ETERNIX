/*
 * The pond's meshes (Division 3), built per streamed chunk in canonical coordinates, like hillsideTerrain.ts:
 *  - the bank: the berm and bed, sampled from the shared ground (so it agrees with the lamps and trees), drawn
 *    only inside the pond footprint;
 *  - the water: one flat surface at the water level, drawn only inside the water radius.
 * A cell belongs to the chunk that owns its centre (chunkGrid.ts). Only the cells the pond touches produce meshes.
 */
import { WORLD_STREAMING_CONFIG } from '../config/worldStreamingConfig';
import { CITY_CELL_INDEX_MAX, CITY_CELL_INDEX_MIN, CITY_NODE_SPACING_METERS, nodeX, nodeZ } from './city/cityLayout';
import { POND_FOOT_RADIUS_M, POND_SITES, POND_WATER_METERS, POND_WATER_RADIUS_M, type PondSite } from './city/pondLayout';
import { chunkOfPoint } from './streaming/chunkGrid';
import type { MeshBuffers } from './roadMeshData';
import type { HillsideGround } from './hillsideGround';

/** Bank grid divisions per cell side: 5 m, the same as the hillside terrain. */
const BANK_SUBDIVISIONS = 40;
/** Water grid divisions per cell side: 2.5 m, so the shoreline is smooth on a 30 m radius. */
const WATER_SUBDIVISIONS = 80;
const NORMAL_EPSILON_METERS = 1;

export interface PondMeshes {
  bank: MeshBuffers | null;
  water: MeshBuffers | null;
  /** The ponds whose cells this chunk holds. Their rim masks are drawn here. */
  sites: readonly PondSite[];
}

/** A cell that a pond's footprint touches, and the pond it belongs to. Two ponds never share a cell (block-sized spacing). */
interface PondCell {
  readonly i: number;
  readonly j: number;
  readonly site: PondSite;
}

const cache = new WeakMap<HillsideGround, Map<string, PondMeshes | null>>();

/** The pond's meshes for canonical chunk (kx, kz), or null when the pond is not in that chunk. */
export function pondMeshesForChunk(kx: number, kz: number, ground: HillsideGround): PondMeshes | null {
  let perGround = cache.get(ground);
  if (!perGround) {
    perGround = new Map();
    cache.set(ground, perGround);
  }
  const key = `${kx},${kz}`;
  if (perGround.has(key)) return perGround.get(key) ?? null;
  const built = buildPondMeshes(kx, kz, ground);
  perGround.set(key, built);
  return built;
}

/** The cells whose square each pond's footprint overlaps, for every pond. */
function pondCells(): PondCell[] {
  const cells: PondCell[] = [];
  const r = POND_FOOT_RADIUS_M;
  for (const site of POND_SITES) {
    for (let i = CITY_CELL_INDEX_MIN; i <= CITY_CELL_INDEX_MAX; i += 1) {
      for (let j = CITY_CELL_INDEX_MIN; j <= CITY_CELL_INDEX_MAX; j += 1) {
        const x0 = nodeX(i);
        const x1 = nodeX(i + 1);
        const z0 = nodeZ(j);
        const z1 = nodeZ(j + 1);
        if (x1 < site.x - r || x0 > site.x + r || z1 < site.z - r || z0 > site.z + r) continue;
        cells.push({ i, j, site });
      }
    }
  }
  return cells;
}

function cellsOfChunk(kx: number, kz: number): PondCell[] {
  const size = WORLD_STREAMING_CONFIG.chunkSizeMeters;
  const half = CITY_NODE_SPACING_METERS / 2;
  return pondCells().filter(({ i, j }) => {
    const owner = chunkOfPoint(nodeX(i) + half, nodeZ(j) + half, size);
    return owner.kx === kx && owner.kz === kz;
  });
}

function buildPondMeshes(kx: number, kz: number, ground: HillsideGround): PondMeshes | null {
  const cells = cellsOfChunk(kx, kz);
  if (cells.length === 0) return null;
  const sites: PondSite[] = [];
  for (const { site } of cells) if (!sites.includes(site)) sites.push(site);
  return { bank: buildBank(cells, ground), water: buildWater(cells), sites };
}

function finish(positions: number[], normals: number[], indices: number[]): MeshBuffers {
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

function buildBank(cells: PondCell[], ground: HillsideGround): MeshBuffers | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const n = BANK_SUBDIVISIONS;
  const stride = n + 1;
  const step = CITY_NODE_SPACING_METERS / n;
  const reach = POND_FOOT_RADIUS_M + step;

  for (const { i, j, site } of cells) {
    const x0 = nodeX(i);
    const z0 = nodeZ(j);
    // Only the grid vertices a kept square uses are emitted, so the buffers hold no unused vertex.
    const used = new Map<number, number>();
    const vertex = (r: number, c: number): number => {
      const key = r * stride + c;
      const known = used.get(key);
      if (known !== undefined) return known;
      const x = x0 + c * step;
      const z = z0 + r * step;
      const y = ground.heightAt(x, z);
      // Normal from the ground's own slope, by central differences.
      const dhdx = (ground.heightAt(x + NORMAL_EPSILON_METERS, z) - ground.heightAt(x - NORMAL_EPSILON_METERS, z)) / (2 * NORMAL_EPSILON_METERS);
      const dhdz = (ground.heightAt(x, z + NORMAL_EPSILON_METERS) - ground.heightAt(x, z - NORMAL_EPSILON_METERS)) / (2 * NORMAL_EPSILON_METERS);
      const length = Math.hypot(dhdx, 1, dhdz);
      const index = positions.length / 3;
      positions.push(x, y, z);
      normals.push(-dhdx / length, 1 / length, -dhdz / length);
      used.set(key, index);
      return index;
    };
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        const mx = x0 + (c + 0.5) * step;
        const mz = z0 + (r + 0.5) * step;
        // Only the squares inside the footprint (plus one step, so the edge meets the flat ground).
        if (Math.hypot(mx - site.x, mz - site.z) > reach) continue;
        const a = vertex(r, c);
        const b = vertex(r, c + 1);
        const d = vertex(r + 1, c);
        const e = vertex(r + 1, c + 1);
        // Two triangles per square, wound so the normal points up (+y).
        indices.push(a, d, e, a, e, b);
      }
    }
  }
  return indices.length === 0 ? null : finish(positions, normals, indices);
}

function buildWater(cells: PondCell[]): MeshBuffers | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const n = WATER_SUBDIVISIONS;
  const step = CITY_NODE_SPACING_METERS / n;

  for (const { i, j, site } of cells) {
    const x0 = nodeX(i);
    const z0 = nodeZ(j);
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        const mx = x0 + (c + 0.5) * step;
        const mz = z0 + (r + 0.5) * step;
        if (Math.hypot(mx - site.x, mz - site.z) >= POND_WATER_RADIUS_M) continue;
        const xa = x0 + c * step;
        const xb = xa + step;
        const za = z0 + r * step;
        const zb = za + step;
        // Two triangles per square, all flat at the water level, facing up.
        const first = positions.length / 3;
        positions.push(xa, POND_WATER_METERS, za, xa, POND_WATER_METERS, zb, xb, POND_WATER_METERS, zb, xb, POND_WATER_METERS, za);
        for (let k = 0; k < 4; k += 1) normals.push(0, 1, 0);
        indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
    }
  }
  return indices.length === 0 ? null : finish(positions, normals, indices);
}
