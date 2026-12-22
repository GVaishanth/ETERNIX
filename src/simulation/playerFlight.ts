/*
 * The player's flight off a cliff (pure, no React or three.js). When the road under the car drops away in one step (the
 * launch lip's end, or any cliff edge), the car leaves the road: it takes off with its speed along its heading and its
 * climb (the grade it was on), flies under gravity and drag (airborne.ts), and lands on the first ground it comes down
 * onto. Steering and throttle do nothing in the air. The car keeps its heading, and it is not snapped to the road
 * while it flies.
 */
import type { VehicleState } from '../core/types';
import { forwardFromYaw, rightFromYaw } from '../core/coordinates';
import { GRAVITY_MPS2, launchVelocity, stepFlight, type FlightState } from './airborne';

/** A road-surface drop this large (metres) in one step is a cliff: the car flies instead of following the road down. */
export const FLIGHT_CLIFF_METERS = 1;

/** A flight in progress: the ballistic state, and the drag coefficient it flies with (vehicleConfig airDragPerMeter). */
export interface PlayerFlight {
  readonly state: FlightState;
  readonly dragPerMeter: number;
}

/**
 * Takes off from a car on the road at the given grade (rise over run, positive uphill). Its speed is along its heading
 * and its climb, and a lateral (sideways) speed carries over. A car leaving downhill (a negative grade) dips as it goes.
 */
export function takeOff(state: VehicleState, grade: number, dragPerMeter: number): PlayerFlight {
  const pitch = Math.atan(grade);
  const forward = forwardFromYaw(state.yaw);
  const right = rightFromYaw(state.yaw);
  const along = launchVelocity(state.speed, pitch, forward.x, forward.z);
  return {
    state: {
      x: state.position.x,
      y: state.position.y,
      z: state.position.z,
      vx: along.vx + state.lateralSpeed * right.x,
      vy: along.vy,
      vz: along.vz + state.lateralSpeed * right.z,
    },
    dragPerMeter,
  };
}

/**
 * The ground under a flight at a point: the higher of the road surface there and the terrain (the mountain over a tunnel
 * is ground too, so a car cannot fall through it). Null when neither is known.
 */
export function groundUnder(roadMeters: number | null, terrainMeters: number | null): number | null {
  if (roadMeters === null) return terrainMeters;
  if (terrainMeters === null) return roadMeters;
  return Math.max(roadMeters, terrainMeters);
}

/** One flight step. Returns the new ballistic state. */
export function stepPlayerFlight(flight: PlayerFlight, dtSeconds: number): PlayerFlight {
  return { state: stepFlight(flight.state, dtSeconds, flight.dragPerMeter), dragPerMeter: flight.dragPerMeter };
}

/**
 * The car on the ground after landing at `groundMeters`. Its heading is kept, and its horizontal velocity is split into
 * the forward speed and the lateral speed for that heading.
 */
export function landedVehicle(state: VehicleState, flight: FlightState, groundMeters: number): VehicleState {
  const forward = forwardFromYaw(state.yaw);
  const right = rightFromYaw(state.yaw);
  return {
    ...state,
    position: { x: flight.x, y: groundMeters, z: flight.z },
    speed: flight.vx * forward.x + flight.vz * forward.z,
    lateralSpeed: flight.vx * right.x + flight.vz * right.z,
  };
}

/*
 * Slow motion over a jump: the world runs at 0.5x at takeoff, 0.75x at the midpoint of the jump, and 1x at landing.
 * The progress is the fraction of the jump elapsed, 0 at takeoff and 1 at the landing. Smooth between the three.
 */
export const JUMP_TIME_SCALE_START = 0.5;
export const JUMP_TIME_SCALE_MID = 0.75;
export const JUMP_TIME_SCALE_END = 1;

function smoothstep01(t: number): number {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
}

/** The time scale for a jump at the given progress (0..1). */
export function jumpTimeScale(progress: number): number {
  const p = Math.min(Math.max(progress, 0), 1);
  if (p <= 0.5) return JUMP_TIME_SCALE_START + (JUMP_TIME_SCALE_MID - JUMP_TIME_SCALE_START) * smoothstep01(p / 0.5);
  return JUMP_TIME_SCALE_MID + (JUMP_TIME_SCALE_END - JUMP_TIME_SCALE_MID) * smoothstep01((p - 0.5) / 0.5);
}

/** Seconds from a state at height y with vertical speed vy until it reaches the ground at 0 (no drag). */
export function ballisticSecondsToGround(y: number, vy: number, gravity: number = GRAVITY_MPS2): number {
  return Math.max(0, (vy + Math.sqrt(vy * vy + 2 * gravity * Math.max(0, y))) / gravity);
}

