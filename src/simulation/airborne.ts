/*
 * Airborne flight (pure, no React or three.js). A car that leaves the road surface, for example off a jump, follows a
 * ballistic arc: gravity pulls it down, and aerodynamic drag slows it. The drag uses the vehicle's own coefficient
 * (vehicleConfig airDragPerMeter, 1/m): the deceleration is k times the speed squared, opposing the velocity. The mass
 * cancels, as it does on the ground.
 *
 * The integrator is semi-implicit Euler at a small fixed step. Heights are metres above the tunnel floor (the world's
 * y), and horizontal positions are metres in the base domain.
 */

import { TERRAIN_CONFIG } from '../config/terrainConfig';

export interface FlightState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/** Fixed flight step, seconds. Small enough that the arc and the landing test are accurate to a few centimetres. */
export const FLIGHT_STEP_SECONDS = 1 / 240;

/** Gravity, m/s^2, from the terrain config. */
export const GRAVITY_MPS2: number = TERRAIN_CONFIG.gravityMps2;

/** One flight step with gravity and drag. Returns a new state; the input is not changed. */
export function stepFlight(state: FlightState, dtSeconds: number, dragPerMeter: number): FlightState {
  const speed = Math.hypot(state.vx, state.vy, state.vz);
  const drag = dragPerMeter * speed;
  const vx = state.vx - drag * state.vx * dtSeconds;
  const vz = state.vz - drag * state.vz * dtSeconds;
  const vy = state.vy - (GRAVITY_MPS2 + drag * state.vy) * dtSeconds;
  return {
    x: state.x + vx * dtSeconds,
    y: state.y + vy * dtSeconds,
    z: state.z + vz * dtSeconds,
    vx,
    vy,
    vz,
  };
}

/** The velocity a car leaves a launch with: speed along the lip's pitch (radians, positive up) and its heading direction. */
export function launchVelocity(speedMps: number, pitchRadians: number, headingX: number, headingZ: number): { vx: number; vy: number; vz: number } {
  const horizontal = speedMps * Math.cos(pitchRadians);
  return { vx: horizontal * headingX, vy: speedMps * Math.sin(pitchRadians), vz: horizontal * headingZ };
}

export interface LandingResult {
  landed: boolean;
  state: FlightState;
  seconds: number;
  /** Lowest clearance over the roof, metres: the height above the roof at the closest point of the flight. */
  minRoofClearance: number;
}

/**
 * Flies the car until it comes down onto the ground. `groundAt` gives the surface height at a horizontal point, or null
 * where there is no road below (the car keeps falling). `roofAt` gives the height of any roof over a point (the bore's
 * crown), or null. The landing is the first step where the car is descending and at or below the ground. The roof
 * clearance is tracked so the caller can reject a flight that clips the roof.
 */
export function flyUntilLanding(
  start: FlightState,
  dragPerMeter: number,
  groundAt: (x: number, z: number) => number | null,
  roofAt: (x: number, z: number) => number | null,
  maxSeconds: number,
): LandingResult {
  let state = start;
  let seconds = 0;
  let minRoofClearance = Number.POSITIVE_INFINITY;
  while (seconds < maxSeconds) {
    const roof = roofAt(state.x, state.z);
    if (roof !== null) minRoofClearance = Math.min(minRoofClearance, state.y - roof);
    const next = stepFlight(state, FLIGHT_STEP_SECONDS, dragPerMeter);
    seconds += FLIGHT_STEP_SECONDS;
    const ground = groundAt(next.x, next.z);
    if (ground !== null && next.vy < 0 && next.y <= ground) {
      return { landed: true, state: { ...next, y: ground }, seconds, minRoofClearance };
    }
    state = next;
  }
  return { landed: false, state, seconds, minRoofClearance };
}
