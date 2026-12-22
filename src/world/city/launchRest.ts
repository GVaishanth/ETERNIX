/*
 * The city's launch gate (city worlds with a ramp into the tunnel): the tunnel's solid for a flight, the ground it lands
 * on, and the ramp's start, where a too-slow car is put back. Pure geometry, no React or three.js.
 */
import { NETWORK_PROFILE } from '../roadBuilders';
import { launchLipHeading, launchLipSpan, launchLipStartFor, type LaunchLipSide } from './launchLip';
import { TUNNEL_FLOOR_METERS } from './cityLayout';
import { insideTunnelSolid } from './tunnelBore';

const SIDES: readonly LaunchLipSide[] = ['west', 'east'];

/** The gate of a city: the tunnel is solid, the flight lands at the tunnel floor, and a refused car is put at the ramp start. */
export function cityLaunchGate(): {
  solid: (x: number, y: number, z: number) => boolean;
  groundMeters: number;
  restFor: (x: number, z: number) => { position: { x: number; y: number; z: number }; yawRadians: number } | null;
} {
  const pad = NETWORK_PROFILE.boundaryHalfWidthMeters;
  return {
    solid: insideTunnelSolid,
    groundMeters: TUNNEL_FLOOR_METERS,
    restFor: (x: number) => {
      // The ramp nearest the car: the lip whose far end is closest to it.
      let side: LaunchLipSide = SIDES[0]!;
      let best = Infinity;
      for (const candidate of SIDES) {
        const distance = Math.abs(x - launchLipSpan(candidate, pad).far);
        if (distance < best) {
          best = distance;
          side = candidate;
        }
      }
      return { position: launchLipStartFor(side, pad), yawRadians: launchLipHeading(side) };
    },
  };
}
