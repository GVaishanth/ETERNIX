/*
 * Terrain under the hillside district. The ground is sampled from the shared ground function (hillsideGround.ts), so the
 * terrain, the street lamps, and the pine trees agree. The roads are carved into the ground, so the asphalt lies on it
 * and never pokes through.
 *
 * It is built per streamed chunk, in canonical (unshifted) coordinates. The chunk's group applies the image offset, the
 * same as its roads. A cell belongs to the chunk that owns its centre (chunkGrid.ts). The chunk grid is offset from the
 * node grid: chunk kx = 2 holds cells 6 and 7, so the mapping is taken from chunkOfPoint, not assumed. Only the hillside
 * cells of a chunk produce terrain, so a chunk away from the hillside has none and costs nothing.
 *
 * The grid is fine (SUBDIVISIONS per cell side). The carve is about 20 m wide, so a coarse grid would cut through it.
 */
import { WORLD_STREAMING_CONFIG } from '../config/worldStreamingConfig';
import { enqueueSlices, type SliceSteps } from './sliceQueue';
import { CITY_NODE_SPACING_METERS, HILLSIDE_CELL_COLUMNS, HILLSIDE_CELL_ROWS, nodeX, nodeZ } from './city/cityLayout';
import { chunkOfPoint } from './streaming/chunkGrid';
import { inTunnelCut } from './city/tunnelBore';
import type { MeshBuffers } from './roadMeshData';
import type { HillsideGround } from './hillsideGround';

/** Grid divisions per cell side. 40 gives a 5 m grid, fine enough for the 20 m carve. */
export const TERRAIN_SUBDIVISIONS = 40;

const NORMAL_EPSILON_METERS = 1;
const cache = new WeakMap<HillsideGround, Map<string, MeshBuffers | null>>();

/**
 * Terrain buffers for the hillside cells of canonical chunk (kx, kz), or null when the chunk has no hillside. Synchronous:
 * a first call builds the whole patch in one go. The renderer uses the time-sliced path below instead, so no chunk is
 * built in one frame.
 */
export function hillsideTerrainForChunk(kx: number, kz: number, ground: HillsideGround): MeshBuffers | null {
  const known = hillsideTerrainState(kx, kz, ground);
  if (known !== undefined) return known;
  const built = runToEnd(patchSteps(kx, kz, ground));
  storeTerrain(ground, kx, kz, built);
  return built;
}

/**
 * The terrain for canonical chunk (kx, kz) if it is already built: the buffers, or null for a chunk with no hillside.
 * Undefined when it has not been built yet, which is when the renderer asks for it with subscribeHillsideTerrain.
 */
export function hillsideTerrainState(kx: number, kz: number, ground: HillsideGround): MeshBuffers | null | undefined {
  const perGround = cache.get(ground);
  if (!perGround) return undefined;
  const key = `${kx},${kz}`;
  return perGround.has(key) ? (perGround.get(key) ?? null) : undefined;
}

function storeTerrain(ground: HillsideGround, kx: number, kz: number, built: MeshBuffers | null): void {
  let perGround = cache.get(ground);
  if (!perGround) {
    perGround = new Map();
    cache.set(ground, perGround);
  }
  perGround.set(`${kx},${kz}`, built);
}

/*
 * Time-sliced builds. A chunk's terrain costs a few hundred milliseconds of heightAt calls, so it is built in slices on
 * the shared queue (sliceQueue.ts), at low priority: a chunk's roads are built first, and the terrain follows. The result
 * is the same buffers as the synchronous build, in the same order.
 */

const groundIds = new WeakMap<HillsideGround, number>();
let nextGroundId = 1;

function groundIdOf(ground: HillsideGround): number {
  let id = groundIds.get(ground);
  if (id === undefined) {
    id = nextGroundId;
    nextGroundId += 1;
    groundIds.set(ground, id);
  }
  return id;
}

function taskKey(kx: number, kz: number, ground: HillsideGround): string {
  return `terrain:${groundIdOf(ground)}:${kx},${kz}`;
}

/** Listeners waiting for a terrain task to finish, by task key. */
const waiting = new Map<string, Set<() => void>>();

/**
 * Asks for the terrain of canonical chunk (kx, kz) to be built in the background. The listener runs once it is in the
 * cache. Returns the function that removes the listener. The build is not cancelled: its result stays cached.
 */
export function subscribeHillsideTerrain(kx: number, kz: number, ground: HillsideGround, listener: () => void): () => void {
  if (hillsideTerrainState(kx, kz, ground) !== undefined) {
    listener();
    return () => undefined;
  }
  const key = taskKey(kx, kz, ground);
  let listeners = waiting.get(key);
  if (!listeners) {
    listeners = new Set();
    waiting.set(key, listeners);
    enqueueSlices(key, buildTerrainSlices(kx, kz, ground, key), 'low');
  }
  const set = listeners;
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

function* buildTerrainSlices(kx: number, kz: number, ground: HillsideGround, key: string): SliceSteps {
  const built = yield* patchSteps(kx, kz, ground);
  storeTerrain(ground, kx, kz, built);
  const listeners = waiting.get(key);
  waiting.delete(key);
  for (const listener of [...(listeners ?? [])]) listener();
}

function runToEnd<T>(steps: Generator<void, T, void>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function cellsOfChunk(kx: number, kz: number): Array<{ i: number; j: number }> {
  const size = WORLD_STREAMING_CONFIG.chunkSizeMeters;
  const half = CITY_NODE_SPACING_METERS / 2;
  const cells: Array<{ i: number; j: number }> = [];
  for (const i of HILLSIDE_CELL_COLUMNS) {
    for (let j = HILLSIDE_CELL_ROWS[0]; j <= HILLSIDE_CELL_ROWS[1]; j += 1) {
      const owner = chunkOfPoint(nodeX(i) + half, nodeZ(j) + half, size);
      if (owner.kx === kx && owner.kz === kz) cells.push({ i, j });
    }
  }
  return cells;
}

/** The patch as a sequence of steps: one yield per grid row. The last step's value is the buffers (or null). */
function* patchSteps(kx: number, kz: number, ground: HillsideGround): Generator<void, MeshBuffers | null, void> {
  const cells = cellsOfChunk(kx, kz);
  if (cells.length === 0) return null;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const spacing = CITY_NODE_SPACING_METERS;
  const n = TERRAIN_SUBDIVISIONS;
  const stride = n + 1;
  const step = spacing / n;

  for (const { i, j } of cells) {
    const x0 = nodeX(i);
    const z0 = nodeZ(j);
    const base = positions.length / 3;
    for (let r = 0; r <= n; r += 1) {
      for (let c = 0; c <= n; c += 1) {
        const x = x0 + c * step;
        const z = z0 + r * step;
        const y = ground.heightAt(x, z);
        // Normal from the ground's own slope, by central differences.
        const dhdx = (ground.heightAt(x + NORMAL_EPSILON_METERS, z) - ground.heightAt(x - NORMAL_EPSILON_METERS, z)) / (2 * NORMAL_EPSILON_METERS);
        const dhdz = (ground.heightAt(x, z + NORMAL_EPSILON_METERS) - ground.heightAt(x, z - NORMAL_EPSILON_METERS)) / (2 * NORMAL_EPSILON_METERS);
        const length = Math.hypot(dhdx, 1, dhdz);
        positions.push(x, y, z);
        normals.push(-dhdx / length, 1 / length, -dhdz / length);
      }
      yield;
    }
    // Two triangles per grid square, wound so the normal points up (+y).
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        // The tunnel bore's footprint is open: no terrain over it (tunnelBore.ts).
        if (inTunnelCut(x0 + (c + 0.5) * step, z0 + (r + 0.5) * step, step)) continue;
        const a = base + r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        indices.push(a, d, e, a, e, b);
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}
