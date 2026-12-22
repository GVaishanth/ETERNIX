import { describe, expect, it } from 'vitest';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { nodeX, nodeZ, CITY_HIGHWAY_ROW, TUNNEL_FLOOR_METERS } from './cityLayout';
import { LAUNCH_LIP_LENGTH_METERS, LAUNCH_LIP_EAST_NODE, LAUNCH_LIP_NODE } from './launchLip';
import { launchSupportForChunk, launchSupportWhole } from './launchSupport';
import { NETWORK_PROFILE } from '../roadBuilders';
import { TUNNEL_BORE_RADIUS_METERS, tunnelSpan } from './tunnelBore';

// The two lips' outer ends: the west lip reaches the west side of the arch, the east lip the east side.
const WEST_FAR_X = nodeX(LAUNCH_LIP_NODE) - NETWORK_PROFILE.boundaryHalfWidthMeters - LAUNCH_LIP_LENGTH_METERS;
const EAST_FAR_X = nodeX(LAUNCH_LIP_EAST_NODE) + NETWORK_PROFILE.boundaryHalfWidthMeters + LAUNCH_LIP_LENGTH_METERS;

describe('launch lip supports', () => {
  it('builds concrete (deck slab) and rebar for both lips', () => {
    const supports = launchSupportWhole();
    expect(supports.concrete).not.toBeNull();
    expect(supports.rebar).not.toBeNull();
    expect(supports.concrete!.triangleCount).toBeGreaterThan(0);
    expect(supports.rebar!.triangleCount).toBeGreaterThan(0);
  });

  it('stands within the two lips, between their far ends, and never below the cut floor', () => {
    const supports = launchSupportWhole();
    const buffers = [supports.concrete!, supports.rebar!];
    for (const buffer of buffers) {
      for (let k = 0; k < buffer.positions.length; k += 3) {
        const x = buffer.positions[k];
        const y = buffer.positions[k + 1];
        expect(x).toBeGreaterThanOrEqual(WEST_FAR_X - 1e-3);
        expect(x).toBeLessThanOrEqual(EAST_FAR_X + 1e-3);
        expect(y).toBeGreaterThanOrEqual(TUNNEL_FLOOR_METERS - 1 - 1e-3);
      }
    }
  });

  it('has nothing inside the bore below the crown: no piers through the tunnel, only the slab above it', () => {
    const supports = launchSupportWhole();
    const { x0, x1, zc } = tunnelSpan();
    const crown = TUNNEL_FLOOR_METERS + TUNNEL_BORE_RADIUS_METERS;
    for (const buffer of [supports.concrete!, supports.rebar!]) {
      for (let k = 0; k < buffer.positions.length; k += 3) {
        const x = buffer.positions[k]!;
        const y = buffer.positions[k + 1]!;
        const z = buffer.positions[k + 2]!;
        const inBore = x > x0 && x < x1 && Math.abs(z - zc) < TUNNEL_BORE_RADIUS_METERS;
        if (inBore) expect(y).toBeGreaterThanOrEqual(crown - 1e-3);
      }
    }
  });

  it('is owned by the chunk that holds the east lip, so the streamed city draws it', () => {
    const { chunkSizeMeters } = WORLD_STREAMING_CONFIG;
    const owner = chunkOfPoint(nodeX(LAUNCH_LIP_EAST_NODE) + 60, nodeZ(CITY_HIGHWAY_ROW), chunkSizeMeters);
    const supports = launchSupportForChunk(owner.kx, owner.kz);
    expect(supports.concrete).not.toBeNull();
  });
});
