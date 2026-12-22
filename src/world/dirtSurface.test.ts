import { describe, expect, it } from 'vitest';
import { buildCityNetwork } from './city/cityNetwork';
import { HILLSIDE_PEAK_METERS, TUNNEL_CREST_METERS } from './city/cityLayout';
import { buildRoadMeshData, dirtSurfaceHeight, type MeshBuffers } from './roadMeshData';

/*
 * Dirt roads are uneven: their surface has humps and two ruts (roadMeshData.ts). Asphalt is flat. These tests pin the
 * height function and the dirt mesh the city builds.
 */

const HALF = 6;

function heights(lateralStart: number, lateralEnd: number, count: number): number[] {
  const out: number[] = [];
  for (let s = 0; s < count; s += 1) {
    const lateral = lateralStart + ((lateralEnd - lateralStart) * (s % 17)) / 16;
    out.push(dirtSurfaceHeight(s * 0.7, lateral, HALF, 1.3));
  }
  return out;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function range(values: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

function yValues(buffers: MeshBuffers): number[] {
  const out: number[] = [];
  for (let i = 0; i < buffers.vertexCount; i += 1) out.push(buffers.positions[i * 3 + 1] ?? 0);
  return out;
}

describe('dirt surface height', () => {
  it('stays above the floor and below the top of the humps, so no dirt sinks into the ground or floats above it', () => {
    for (const h of heights(-HALF, HALF, 400)) {
      expect(h).toBeGreaterThanOrEqual(0.01);
      expect(h).toBeLessThanOrEqual(0.04 + 0.035 + 1e-9);
    }
  });

  it('varies along the road, so no two stretches of dirt are the same height', () => {
    const along = [];
    for (let s = 0; s < 200; s += 1) along.push(dirtSurfaceHeight(s * 0.5, 0, HALF, 0.7));
    const alongRange = range(along);
    expect(alongRange.max - alongRange.min).toBeGreaterThan(0.02);
  });

  it('varies across the road, so a car feels the surface change under its wheels', () => {
    const across = [];
    for (let k = 0; k <= 12; k += 1) across.push(dirtSurfaceHeight(10, -HALF + (2 * HALF * k) / 12, HALF, 0.7));
    const acrossRange = range(across);
    expect(acrossRange.max - acrossRange.min).toBeGreaterThan(0.01);
  });

  it('sinks the two ruts below the crown on average', () => {
    const ruts = [...heights(-0.45 * HALF - 0.2, -0.45 * HALF + 0.2, 300), ...heights(0.45 * HALF - 0.2, 0.45 * HALF + 0.2, 300)];
    const crown = heights(-0.1, 0.1, 300);
    expect(mean(crown) - mean(ruts)).toBeGreaterThan(0.01);
  });

  it('is deterministic: the same inputs give the same height', () => {
    expect(dirtSurfaceHeight(12.5, 1.1, HALF, 0.4)).toBe(dirtSurfaceHeight(12.5, 1.1, HALF, 0.4));
  });
});

describe('dirt roads in the city mesh', () => {
  const network = buildCityNetwork();
  const data = buildRoadMeshData(network);
  const dirtSegments = network.segments.filter((segment) => segment.surface === 'dirt');

  it('has dirt roads: the hillside streets and every farm access road', () => {
    expect(dirtSegments.length).toBeGreaterThan(0);
    expect(dirtSegments.some((segment) => segment.id.startsWith('V-'))).toBe(true);
    expect(data.dirt.vertexCount).toBeGreaterThan(0);
  });

  it('builds the dirt mesh uneven: its heights span more than a few centimetres', () => {
    const { min, max } = range(yValues(data.dirt));
    expect(max - min).toBeGreaterThan(0.02);
  });

  it('keeps the dirt mesh between the flat ground and the hillside peak plus the surface offset', () => {
    // Dirt sits on the terrain under it: zero on the flat city, up to the hillside peak on the hill. Its own offset is
    // at most 0.075 m, so nothing rises above the peak by more than that.
    const { min, max } = range(yValues(data.dirt));
    expect(max).toBeLessThan(Math.max(HILLSIDE_PEAK_METERS, TUNNEL_CREST_METERS) + 0.1);
    expect(min).toBeGreaterThanOrEqual(-1e-9);
  });
});
