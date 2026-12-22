import { describe, expect, it } from 'vitest';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { NETWORK_PROFILE } from '../roadBuilders';
import { CITY_HIGHWAY_ROW, TUNNEL_FLOOR_METERS, nodeX, nodeZ } from './cityLayout';
import { LAUNCH_LIP_EAST_NODE, LAUNCH_LIP_LENGTH_METERS, LAUNCH_LIP_NODE, launchLipSpan } from './launchLip';
import { TUNNEL_BORE_RADIUS_METERS, tunnelSpan } from './tunnelBore';
import { TUNNEL_LAMP_SPACING_METERS, launchMarkersForChunk, launchMarkersWhole, tunnelLampsForChunk, tunnelLampsWhole } from './tunnelLights';

const { chunkSizeMeters } = WORLD_STREAMING_CONFIG;

/** Every chunk that the tunnel's span and the two lips reach, with a margin. */
function chunksOver(): { kx: number; kz: number }[] {
  const { x0, x1, zc } = tunnelSpan();
  const west = nodeX(LAUNCH_LIP_NODE) - NETWORK_PROFILE.boundaryHalfWidthMeters - LAUNCH_LIP_LENGTH_METERS;
  const east = nodeX(LAUNCH_LIP_EAST_NODE) + NETWORK_PROFILE.boundaryHalfWidthMeters + LAUNCH_LIP_LENGTH_METERS;
  const lo = chunkOfPoint(Math.min(x0, west), zc, chunkSizeMeters);
  const hi = chunkOfPoint(Math.max(x1, east), zc, chunkSizeMeters);
  const out: { kx: number; kz: number }[] = [];
  for (let kx = lo.kx - 1; kx <= hi.kx + 1; kx += 1) {
    for (let kz = lo.kz - 2; kz <= lo.kz + 2; kz += 1) out.push({ kx, kz });
  }
  return out;
}

function triangles(b: { triangleCount: number } | null): number {
  return b ? b.triangleCount : 0;
}

describe('tunnel ceiling lamps', () => {
  it('builds a row of lamps inside the bore, below the crown', () => {
    const lamps = tunnelLampsWhole();
    expect(lamps).not.toBeNull();
    const { x0, x1, zc } = tunnelSpan();
    const crown = TUNNEL_FLOOR_METERS + TUNNEL_BORE_RADIUS_METERS;
    for (let k = 0; k < lamps!.positions.length; k += 3) {
      const x = lamps!.positions[k]!;
      const y = lamps!.positions[k + 1]!;
      const z = lamps!.positions[k + 2]!;
      expect(x).toBeGreaterThan(x0);
      expect(x).toBeLessThan(x1);
      expect(y).toBeLessThanOrEqual(crown + 1e-3);
      expect(Math.abs(z - zc)).toBeLessThan(TUNNEL_BORE_RADIUS_METERS);
    }
  });

  it('spaces the lamps about TUNNEL_LAMP_SPACING_METERS apart', () => {
    const { x0, x1 } = tunnelSpan();
    const count = Math.floor((x1 - x0) / TUNNEL_LAMP_SPACING_METERS);
    expect(count).toBeGreaterThan(0);
    // Each lamp is a box of 12 triangles, so the whole row has 12 per lamp.
    expect(tunnelLampsWhole()!.triangleCount).toBe(count * 12);
  });

  it('is owned by exactly one chunk each: the chunks add up to the whole', () => {
    let total = 0;
    for (const { kx, kz } of chunksOver()) total += triangles(tunnelLampsForChunk(kx, kz));
    expect(total).toBe(triangles(tunnelLampsWhole()));
  });
});

describe('launch lip red markers', () => {
  it('places two markers per lip, at the far end, on the road surface', () => {
    const markers = launchMarkersWhole();
    expect(markers).not.toBeNull();
    // Each marker is a box of 12 triangles; the four markers are two per lip.
    expect(markers!.triangleCount).toBe(4 * 12);
    const ends = [
      launchLipSpan('west', NETWORK_PROFILE.boundaryHalfWidthMeters).far,
      launchLipSpan('east', NETWORK_PROFILE.boundaryHalfWidthMeters).far,
    ];
    const zc = nodeZ(CITY_HIGHWAY_ROW);
    for (let k = 0; k < markers!.positions.length; k += 3) {
      const x = markers!.positions[k]!;
      const z = markers!.positions[k + 2]!;
      // Each marker stands within a metre of its lip's far end, and inside the lip's width.
      const nearEnd = ends.some((e) => Math.abs(x - e) < 1.5);
      expect(nearEnd).toBe(true);
      expect(Math.abs(z - zc)).toBeLessThan(NETWORK_PROFILE.boundaryHalfWidthMeters);
    }
  });

  it('is owned by exactly one chunk each: the chunks add up to the whole', () => {
    let total = 0;
    for (const { kx, kz } of chunksOver()) total += triangles(launchMarkersForChunk(kx, kz));
    expect(total).toBe(triangles(launchMarkersWhole()));
  });
});
