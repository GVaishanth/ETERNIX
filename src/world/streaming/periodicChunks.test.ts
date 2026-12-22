import { describe, expect, it } from 'vitest';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { WORLD_WRAP_CONFIG } from '../../config/worldWrapConfig';
import { buildLoopCityNetwork } from '../city/cityNetwork';
import { chunkKey, chunkOfPoint, parseChunkKey } from './chunkGrid';
import {
  assertStreamingFitsPeriod,
  canonicalChunk,
  chunkImage,
  chunkPeriodFor,
  contentKeyOf,
  footprintOwnersAt,
  imageOffsetMeters,
  logicalChunk,
} from './periodicChunks';
import { selectChunks } from './wantedChunks';
import { buildWorldIndex } from './worldIndex';

const PERIOD = WORLD_WRAP_CONFIG.periodNodes * WORLD_WRAP_CONFIG.nodeSpacingMeters;
const SIZE = WORLD_STREAMING_CONFIG.chunkSizeMeters;
const ORIGIN = WORLD_WRAP_CONFIG.baseOriginMeters;
const CHUNKS = PERIOD / SIZE;
/** The canonical chunk range of the loop: from the origin's chunk, CHUNKS chunks long. */
const CANON_MIN = ORIGIN / SIZE;
const CANON_MAX = CANON_MIN + CHUNKS - 1;
const LOAD = WORLD_STREAMING_CONFIG.loadRadiusMeters;
const ROW_Z = -400; // Node row j = 0.

const index = buildWorldIndex(buildLoopCityNetwork(), SIZE);

/** Shifts every logical key of a selection by a whole number of periods on x. */
function shiftKeys(keys: Set<string>, periods: number): Set<string> {
  const out = new Set<string>();
  for (const key of keys) {
    const coord = parseChunkKey(key);
    if (!coord) throw new Error(key);
    out.add(chunkKey({ kx: coord.kx + periods * CHUNKS, kz: coord.kz }));
  }
  return out;
}

describe('chunk period', () => {
  it('is fifteen 400 m chunks per 6000 m period, with the base domain on the chunk grid, chunks -4 to 10', () => {
    const period = chunkPeriodFor(PERIOD, SIZE, ORIGIN);
    expect(period.chunksPerPeriod).toBe(15);
    expect(period.minChunk).toBe(-4);
    expect(CANON_MAX).toBe(10);
    expect(index.period).not.toBeNull();
  });

  it('accepts an odd number of chunks, and refuses a period that is not whole or an origin off the chunk grid', () => {
    expect(() => chunkPeriodFor(2500, SIZE, ORIGIN)).toThrow(RangeError);
    expect(() => chunkPeriodFor(2450, SIZE, ORIGIN)).toThrow(RangeError);
    expect(() => chunkPeriodFor(PERIOD, SIZE, ORIGIN - 50)).toThrow(RangeError);
    expect(chunkPeriodFor(PERIOD, SIZE, ORIGIN).chunksPerPeriod).toBe(CHUNKS);
  });

  it('maps every logical chunk to exactly one canonical chunk and an image', () => {
    const period = chunkPeriodFor(PERIOD, SIZE, ORIGIN);
    for (const kx of [-9, -4, -3, -1, 0, 2, 3, 4, 8]) {
      const canonical = canonicalChunk(period, { kx, kz: 0 });
      expect(canonical.kx).toBeGreaterThanOrEqual(CANON_MIN);
      expect(canonical.kx).toBeLessThanOrEqual(CANON_MAX);
      const { mx } = chunkImage(period, { kx, kz: 0 });
      expect(logicalChunk(period, canonical, mx, 0).kx).toBe(kx);
    }
    // The first logical chunk past the canonical range is the canonical minimum one period east. The minimum is canonical itself.
    expect(canonicalChunk(period, { kx: CANON_MAX + 1, kz: 0 }).kx).toBe(CANON_MIN);
    expect(chunkImage(period, { kx: CANON_MAX + 1, kz: 0 }).mx).toBe(1);
    expect(chunkImage(period, { kx: CANON_MIN, kz: 0 }).mx).toBe(0);
  });

  it('keeps every chunk with content in the canonical range', () => {
    for (const coord of index.chunks.values()) {
      expect(coord.kx).toBeGreaterThanOrEqual(CANON_MIN);
      expect(coord.kx).toBeLessThanOrEqual(CANON_MAX);
      expect(coord.kz).toBeGreaterThanOrEqual(CANON_MIN);
      expect(coord.kz).toBeLessThanOrEqual(CANON_MAX);
    }
  });

  it('draws a logical chunk at the image offset of its canonical content', () => {
    // The first logical chunk past the canonical range is the canonical minimum one period east.
    const east = chunkKey({ kx: CANON_MAX + 1, kz: -1 });
    const canonMin = chunkKey({ kx: CANON_MIN, kz: -1 });
    expect(contentKeyOf(index.period, east)).toBe(canonMin);
    expect(imageOffsetMeters(index.period, east)).toEqual({ x: PERIOD, z: 0 });
    expect(imageOffsetMeters(index.period, canonMin)).toEqual({ x: 0, z: 0 });
    expect(contentKeyOf(index.period, east)).not.toBe(east);
    expect(contentKeyOf(null, 'C-1-2')).toBe('C-1-2');
    expect(imageOffsetMeters(null, 'C-1-2')).toEqual({ x: 0, z: 0 });
  });
});

describe('wanted chunks on the torus', () => {
  it('is periodic: a point one period away wants the same chunks, one period along', () => {
    const points = [
      { x: 1100, z: ROW_Z },
      { x: 1205, z: ROW_Z },
      { x: -1195, z: 300 },
      { x: 0, z: 0 },
    ];
    for (const point of points) {
      const here = selectChunks(index, point, LOAD);
      const there = selectChunks(index, { x: point.x + PERIOD, z: point.z }, LOAD);
      expect(there).toEqual(shiftKeys(here, 1));
    }
  });

  it('changes continuously as the car crosses the east seam', () => {
    let previous: Set<string> | null = null;
    for (let x = 1500; x <= 1700; x += 5) {
      const current = selectChunks(index, { x, z: ROW_Z }, LOAD);
      if (previous) {
        let changed = 0;
        for (const key of current) if (!previous.has(key)) changed += 1;
        for (const key of previous) if (!current.has(key)) changed += 1;
        // A few chunks enter and leave per 5 m step at most, never the whole set.
        expect(changed, `x=${x}`).toBeLessThanOrEqual(12);
      }
      expect(current.has(chunkKey(chunkOfPoint(x, ROW_Z, SIZE))), `car chunk at x=${x}`).toBe(true);
      previous = current;
    }
  });

  it('keeps the road across the seam loaded on both sides', () => {
    // H-23-0 (node 23 to node 24, x 4200..4400) is owned by logical chunk 10. Just past the seam the car is in logical
    // chunk 11, so the owner must still be wanted, at its own image.
    // The seam is at x = 4400. The wanted set is a window of logical chunks, so it covers chunk 10 (the owner) and
    // chunk 11 (its image across the seam) from either side of the seam.
    const seam = WORLD_WRAP_CONFIG.baseOriginMeters + PERIOD;
    const before = chunkKey({ kx: CANON_MAX, kz: -1 });
    const after = chunkKey({ kx: CANON_MAX + 1, kz: -1 });
    for (const x of [seam - 5, seam + 5]) {
      const wanted = selectChunks(index, { x, z: ROW_Z }, LOAD);
      expect(wanted.has(before), `owner west of the seam, car at x=${x}`).toBe(true);
      expect(wanted.has(after), `image east of the seam, car at x=${x}`).toBe(true);
    }
  });

  it('names the owner of an urgent footprint at the image of the car', () => {
    const owners = footprintOwnersAt(index.footprints, index.period!, WORLD_WRAP_CONFIG.baseOriginMeters + PERIOD + 5, ROW_Z);
    expect(owners).toContain(chunkKey({ kx: CANON_MAX + 1, kz: -1 }));
  });
});

describe('streaming reach', () => {
  it('fits in half a period with the shipped configuration', () => {
    const period = chunkPeriodFor(PERIOD, SIZE, ORIGIN);
    expect(() => assertStreamingFitsPeriod(period, WORLD_STREAMING_CONFIG.maxLoadRadiusMeters + WORLD_STREAMING_CONFIG.keepMarginMeters)).not.toThrow();
  });

  it('refuses a reach of half a period or more', () => {
    const period = chunkPeriodFor(PERIOD, SIZE, ORIGIN);
    expect(() => assertStreamingFitsPeriod(period, PERIOD / 2)).toThrow(RangeError);
  });

  it('has a ground plane larger than twice the streaming reach', () => {
    const reach = WORLD_STREAMING_CONFIG.maxLoadRadiusMeters + WORLD_STREAMING_CONFIG.keepMarginMeters;
    expect(WORLD_WRAP_CONFIG.loopGroundSizeMeters).toBeGreaterThan(2 * reach);
  });
});

