import type { TollGateState } from '../simulation/tollGates';

/**
 * The toll gates' presentation feed, written once per tick by the render loop from the simulation. Plain values: the
 * gate meshes read it each frame, so it causes no React work and the simulation is never changed by rendering.
 */
export interface TollGateFeed {
  /** Simulated time, seconds. The clock for the break animation. */
  simSeconds: number;
  /** Gate states, by id. Empty when the world has no gates. */
  gates: readonly TollGateState[];
}

export const tollGateFeed: TollGateFeed = {
  simSeconds: 0,
  gates: [],
};

/** The arm snaps up to this angle when broken, radians (about 83 degrees). */
const SNAP_ANGLE_RADIANS = 1.45;
/** Time the arm takes to snap up, seconds. */
const SNAP_SECONDS = 0.7;

/**
 * Arm angle at a time since the break: a quick snap up, then a short damped wobble. Zero while the gate stands.
 * Pure, so the break timing can be tested without a renderer.
 */
export function tollArmAngle(ageSeconds: number): number {
  if (!(ageSeconds >= 0)) return 0;
  const s = Math.min(1, ageSeconds / SNAP_SECONDS);
  const ease = 1 - (1 - s) ** 3;
  const wobble = Math.exp(-4 * ageSeconds) * Math.sin(18 * ageSeconds) * 0.08;
  return ease * SNAP_ANGLE_RADIANS + wobble;
}
