import { describe, expect, it } from 'vitest';
import { nodeX, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, TUNNEL_FLOOR_METERS } from './cityLayout';
import { tunnelPortalWhole } from './tunnelPortal';
import { TUNNEL_BORE_RADIUS_METERS } from './tunnelBore';

describe('tunnel portals', () => {
  it('builds a frame and lights for both mouths', () => {
    const portals = tunnelPortalWhole();
    expect(portals.concrete).not.toBeNull();
    expect(portals.light).not.toBeNull();
    expect(portals.concrete!.triangleCount).toBeGreaterThan(0);
    expect(portals.light!.triangleCount).toBeGreaterThan(0);
  });

  it('stands at the two mouths and nowhere else along the bore', () => {
    const portals = tunnelPortalWhole();
    const west = nodeX(TUNNEL_FIRST_NODE);
    const east = nodeX(TUNNEL_LAST_NODE);
    for (const buffer of [portals.concrete!, portals.light!]) {
      for (let k = 0; k < buffer.positions.length; k += 3) {
        const x = buffer.positions[k]!;
        const nearWest = Math.abs(x - west) <= 2;
        const nearEast = Math.abs(x - east) <= 2;
        // The sign board and frame are within the depth of a mouth; nothing sits mid-tunnel.
        expect(nearWest || nearEast, `x ${x}`).toBe(true);
      }
    }
  });

  it('keeps the frame and sign above the road floor, so no car meets them', () => {
    const portals = tunnelPortalWhole();
    for (const buffer of [portals.concrete!, portals.light!]) {
      for (let k = 1; k < buffer.positions.length; k += 3) {
        expect(buffer.positions[k]!).toBeGreaterThanOrEqual(TUNNEL_FLOOR_METERS - 1e-6);
      }
    }
    // The arch clears the bore's crown: the highest frame point is above the bore radius.
    let top = 0;
    for (let k = 1; k < portals.concrete!.positions.length; k += 3) top = Math.max(top, portals.concrete!.positions[k]!);
    expect(top).toBeGreaterThan(TUNNEL_BORE_RADIUS_METERS);
  });
});
