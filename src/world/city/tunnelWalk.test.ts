import { describe, expect, it } from 'vitest';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { CITY_HIGHWAY_ROW, TUNNEL_FLOOR_METERS, nodeX, nodeZ, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE } from './cityLayout';
import { TUNNEL_WALK_HEIGHT_METERS, TUNNEL_WALK_WIDTH_METERS, tunnelSpan, tunnelWalkForChunk, tunnelWalkWhole } from './tunnelBore';

/*
 * The tunnel walks are built per streamed chunk from strips, and the whole-span walk for a city that is not streamed. The
 * chunk walks must join end to end: no gap where one chunk stops and the next starts, and no strip drawn twice.
 */

const chunkSize = WORLD_STREAMING_CONFIG.chunkSizeMeters;
const { x0, x1, zc } = tunnelSpan();

/** Every canonical chunk that could own a strip of the walk, with a margin either side. */
function chunksAlongWalk(): { kx: number; kz: number }[] {
  const first = chunkOfPoint(x0, zc, chunkSize);
  const last = chunkOfPoint(x1, zc, chunkSize);
  const out: { kx: number; kz: number }[] = [];
  for (let kx = first.kx - 1; kx <= last.kx + 1; kx += 1) {
    for (let kz = first.kz - 1; kz <= first.kz + 1; kz += 1) out.push({ kx, kz });
  }
  return out;
}

function xsOf(positions: Float32Array): number[] {
  const xs: number[] = [];
  for (let k = 0; k < positions.length; k += 3) xs.push(positions[k] as number);
  return xs;
}

describe('tunnel walks: chunk pieces join end to end', () => {
  it('the walk spans exactly from the first portal node to the last', () => {
    expect(x0).toBe(nodeX(TUNNEL_FIRST_NODE));
    expect(x1).toBe(nodeX(TUNNEL_LAST_NODE));
    expect(zc).toBe(nodeZ(CITY_HIGHWAY_ROW));
  });

  it('the chunk pieces cover the whole span with no gap between strips', () => {
    const xs = new Set<number>();
    for (const { kx, kz } of chunksAlongWalk()) {
      const walk = tunnelWalkForChunk(kx, kz);
      if (walk) for (const x of xsOf(walk.positions)) xs.add(Math.round(x * 1000) / 1000);
    }
    const sorted = [...xs].sort((a, b) => a - b);
    expect(sorted[0]).toBeCloseTo(x0, 3);
    expect(sorted[sorted.length - 1]).toBeCloseTo(x1, 3);
    for (let k = 1; k < sorted.length; k += 1) {
      expect((sorted[k] as number) - (sorted[k - 1] as number)).toBeLessThan(5.01);
    }
  });

  it('each strip is drawn in exactly one chunk: the chunk triangles add up to the whole walk', () => {
    const whole = tunnelWalkWhole();
    expect(whole).not.toBeNull();
    let triangles = 0;
    for (const { kx, kz } of chunksAlongWalk()) {
      triangles += tunnelWalkForChunk(kx, kz)?.triangleCount ?? 0;
    }
    expect(triangles).toBe(whole?.triangleCount ?? -1);
  });

  it('the walks are on both sides, outside the drivable boundary, and rise TUNNEL_WALK_HEIGHT above the floor', () => {
    const whole = tunnelWalkWhole();
    expect(whole).not.toBeNull();
    const p = whole?.positions ?? new Float32Array();
    let minAbsZ = Infinity;
    let maxAbsZ = 0;
    let minY = Infinity;
    let maxY = -Infinity;
    let below = 0;
    let above = 0;
    for (let k = 0; k < p.length; k += 3) {
      const z = (p[k + 2] as number) - zc;
      minAbsZ = Math.min(minAbsZ, Math.abs(z));
      maxAbsZ = Math.max(maxAbsZ, Math.abs(z));
      const y = p[k + 1] as number;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      if (z < 0) below += 1;
      else above += 1;
    }
    expect(minAbsZ).toBeCloseTo(HIGHWAY_BOUNDARY_HALF_WIDTH_METERS, 3);
    expect(maxAbsZ).toBeCloseTo(HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + TUNNEL_WALK_WIDTH_METERS, 3);
    expect(minY).toBeCloseTo(TUNNEL_FLOOR_METERS, 3);
    expect(maxY).toBeCloseTo(TUNNEL_FLOOR_METERS + TUNNEL_WALK_HEIGHT_METERS, 3);
    expect(below).toBeGreaterThan(0);
    expect(above).toBeGreaterThan(0);
  });

  it('a chunk away from the tunnel holds no walk', () => {
    expect(tunnelWalkForChunk(-500, -500)).toBeNull();
  });
});
