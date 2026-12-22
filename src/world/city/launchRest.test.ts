import { describe, expect, it } from 'vitest';
import { NETWORK_PROFILE } from '../roadBuilders';
import { flightEntersSolid } from '../../simulation/launchGate';
import { takeOff } from '../../simulation/playerFlight';
import { createVehicleState } from '../../simulation/vehicle';
import { cityLaunchGate } from './launchRest';
import { LAUNCH_LIP_LENGTH_METERS, LAUNCH_LIP_NODE, launchLipHeightMeters, launchLipSpan, launchLipStartFor } from './launchLip';
import { nodeX } from './cityLayout';
import { insideTunnelSolid, tunnelSpan } from './tunnelBore';

const KMH = 1 / 3.6;
const LIP_END_HEIGHT_METERS = launchLipHeightMeters(launchLipStartFor('west', NETWORK_PROFILE.boundaryHalfWidthMeters).y, LAUNCH_LIP_LENGTH_METERS);

/** A car at the west lip's far end, at a speed, rolling off the lip into the tunnel's span. */
function leaveLipEnd(speedKph: number) {
  const pad = NETWORK_PROFILE.boundaryHalfWidthMeters;
  const far = launchLipSpan('west', pad).far;
  const { zc } = tunnelSpan();
  const state = { ...createVehicleState({ x: far, y: LIP_END_HEIGHT_METERS, z: zc }, -Math.PI / 2), speed: speedKph * KMH, lateralSpeed: 0 };
  return { flight: takeOff(state, 0.079, 0.0004).state, far };
}

describe('city launch gate', () => {
  it('the tunnel solid is the bore section over the tunnel span, not the sky above the cut', () => {
    const { x0, x1, zc } = tunnelSpan();
    const mid = (x0 + x1) / 2;
    expect(insideTunnelSolid(mid, 2, zc)).toBe(true);
    expect(insideTunnelSolid(mid, 40, zc)).toBe(false);
    expect(insideTunnelSolid(x0 - 5, 2, zc)).toBe(false);
  });

  it('refuses a slow car (60 km/h) whose path enters the arch', () => {
    const gate = cityLaunchGate();
    const { flight } = leaveLipEnd(60);
    expect(flightEntersSolid(flight, 0.0004, gate.solid, gate.groundMeters)).toBe(true);
  });

  it('lets a car at 180 km/h jump: its path clears the portal frame (with the 138 m lip the threshold is about 105 km/h; 150 km/h also clears)', () => {
    const gate = cityLaunchGate();
    const { flight } = leaveLipEnd(180);
    expect(flightEntersSolid(flight, 0.0004, gate.solid, gate.groundMeters)).toBe(false);
  });

  it('puts a refused car on the lip start, facing up the ramp', () => {
    const gate = cityLaunchGate();
    const rest = gate.restFor(launchLipSpan('west', NETWORK_PROFILE.boundaryHalfWidthMeters).far, 800);
    expect(rest).not.toBeNull();
    expect(rest!.position.x).toBeCloseTo(nodeX(LAUNCH_LIP_NODE) - NETWORK_PROFILE.boundaryHalfWidthMeters, 3);
    expect(rest!.yawRadians).toBeCloseTo(-Math.PI / 2, 6);
  });
});
