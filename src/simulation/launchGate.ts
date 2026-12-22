/*
 * The launch gate (pure, no React or three.js). Before a car takes off a ramp, its ballistic path is walked forward: if
 * the path enters solid (the tunnel's arch and bore, as the world reports it) before the car lands, the car is too slow
 * to clear the tunnel. It is put back on the ramp, stationary, instead of flying into the arch. Otherwise it jumps.
 */
import { stepFlight, type FlightState } from './airborne';

/** Time step of the predicted path, seconds. Fine enough that a clip of the arch is not skipped. */
export const LAUNCH_PREDICT_STEP_SECONDS = 1 / 120;
/** Longest predicted flight, seconds. A flight still in the air after this is treated as clear. */
export const LAUNCH_PREDICT_MAX_SECONDS = 20;

/** A point the world reports as solid (a tunnel, an arch). */
export type SolidTest = (x: number, y: number, z: number) => boolean;

/**
 * True when the ballistic path from `start` enters solid before it comes down to `landedBelowMeters`. It samples the path
 * with the same drag as the real flight. The path is walked until it has landed or the time runs out.
 */
export function flightEntersSolid(
  start: FlightState,
  dragPerMeter: number,
  solid: SolidTest,
  landedBelowMeters: number,
): boolean {
  let state = start;
  const steps = Math.ceil(LAUNCH_PREDICT_MAX_SECONDS / LAUNCH_PREDICT_STEP_SECONDS);
  for (let k = 0; k < steps; k += 1) {
    if (solid(state.x, state.y, state.z)) return true;
    if (state.vy < 0 && state.y <= landedBelowMeters) return false;
    state = stepFlight(state, LAUNCH_PREDICT_STEP_SECONDS, dragPerMeter);
  }
  return false;
}
