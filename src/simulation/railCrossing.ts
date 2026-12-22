/*
 * The level crossing on the highway (simulation side). Pure: no React and no three.js.
 *
 * A train runs north-south along a track that crosses the highway. Each cycle of the schedule the warning lights start,
 * the barrier arms lower, the train passes, and the arms lift again. The schedule is a function of time only, so the
 * render and the simulation read the same state for any moment.
 *
 * Coordinates: x runs along the highway, z across it (the track runs along z). The barrier arms stand on the two sides
 * of the track, at x = crossing x ± armOffsetMeters, and span the road's width in z.
 */

export interface RailCrossingLayout {
  /** Centre of the track, x. */
  x: number;
  /** Centre of the highway, z. The road spans z ± roadHalfWidthMeters. */
  z: number;
  roadHalfWidthMeters: number;
  /** Half the track length, along z. */
  trackHalfLengthMeters: number;
  /** Distance of each barrier arm from the track centre, along x. */
  armOffsetMeters: number;
}

/** Seconds per cycle of the schedule. */
export const RAIL_CYCLE_SECONDS = 90;
/** The lights and the arms start this long before the train reaches the highway. */
export const RAIL_WARNING_LEAD_SECONDS = 6;
/** Time for an arm to lower or lift, seconds. */
export const RAIL_ARM_MOVE_SECONDS = 1.5;
/** Cycle time at which the train's front enters the far end of the track. */
export const RAIL_TRAIN_START_SECONDS = 30;
export const RAIL_TRAIN_SPEED_MPS = 20;
export const RAIL_TRAIN_LENGTH_METERS = 60;
/** Half the width of the train, metres. */
export const RAIL_TRAIN_HALF_WIDTH_METERS = 1.6;
/** The train runs this far past each end of the track, metres. */
const RAIL_TRAIN_OVERRUN_METERS = 80;
/** A car within this distance of the train's footprint is hit, metres. */
const RAIL_CAR_HALF_WIDTH_METERS = 1.2;
/** Barrier fraction at which the arm blocks a car: 0 is fully lifted, 1 fully lowered. */
const RAIL_BLOCK_FRACTION = 0.9;
/** Warning lights flash at this many on/off cycles per second. */
const RAIL_FLASH_HZ = 2;

/** Where the train's front is, along z, at a cycle time. Null when no train is on the track at that time. */
export function trainFrontZ(layout: RailCrossingLayout, cycleSeconds: number): number | null {
  const start = -layout.trackHalfLengthMeters - RAIL_TRAIN_OVERRUN_METERS;
  const end = layout.trackHalfLengthMeters + RAIL_TRAIN_OVERRUN_METERS + RAIL_TRAIN_LENGTH_METERS;
  const elapsed = cycleSeconds - RAIL_TRAIN_START_SECONDS;
  if (elapsed < 0) return null;
  const front = start + RAIL_TRAIN_SPEED_MPS * elapsed;
  return front > end ? null : front;
}

/** Cycle time at which the train's rear has cleared the road, so the arms may lift. */
export function clearSeconds(layout: RailCrossingLayout): number {
  // The rear is the front minus the train length. It clears the road when it is past the road's far edge.
  const start = -layout.trackHalfLengthMeters - RAIL_TRAIN_OVERRUN_METERS;
  const frontAtClear = layout.roadHalfWidthMeters + RAIL_TRAIN_LENGTH_METERS + 1;
  return RAIL_TRAIN_START_SECONDS + (frontAtClear - start) / RAIL_TRAIN_SPEED_MPS;
}

export interface RailCrossingSnapshot {
  /** Barrier fraction: 0 lifted, 1 lowered. Moves over RAIL_ARM_MOVE_SECONDS. */
  barrier: number;
  /** True while the warning lights are on (they flash). */
  warning: boolean;
  /** The light that is lit now: true for the red lamp, false for the other. Meaningful while warning is true. */
  lampOn: boolean;
  /** Front of the train along z, metres, or null when no train is on the track. */
  trainFrontZ: number | null;
}

/** The state of the crossing at a simulated time. Pure: the same time gives the same state. */
export function railCrossingAt(layout: RailCrossingLayout, nowSeconds: number): RailCrossingSnapshot {
  const t = ((nowSeconds % RAIL_CYCLE_SECONDS) + RAIL_CYCLE_SECONDS) % RAIL_CYCLE_SECONDS;
  const lowerStart = RAIL_TRAIN_START_SECONDS - RAIL_WARNING_LEAD_SECONDS;
  const clear = clearSeconds(layout);
  const raiseEnd = clear + RAIL_ARM_MOVE_SECONDS;
  let barrier = 0;
  if (t >= lowerStart && t < lowerStart + RAIL_ARM_MOVE_SECONDS) {
    barrier = (t - lowerStart) / RAIL_ARM_MOVE_SECONDS;
  } else if (t >= lowerStart + RAIL_ARM_MOVE_SECONDS && t < clear) {
    barrier = 1;
  } else if (t >= clear && t < raiseEnd) {
    barrier = 1 - (t - clear) / RAIL_ARM_MOVE_SECONDS;
  }
  const warning = t >= lowerStart && t < raiseEnd;
  const lampOn = Math.floor(t * RAIL_FLASH_HZ * 2) % 2 === 0;
  return { barrier, warning, lampOn, trainFrontZ: trainFrontZ(layout, t) };
}

export interface RailCrossingStep {
  /** The car tried to cross an arm's line while the barrier was down: it must stop before the arm. */
  blocked: boolean;
  /** The car is on the track while the train passes: it is hit and must stop. */
  hit: boolean;
}

/**
 * Checks one fixed step of the car. A car that crosses one of the two arm lines while the barrier is lowered is blocked
 * (the caller returns it to where it was). A car that is on the track when the train's footprint reaches it is hit.
 */
export function stepRailCrossing(
  layout: RailCrossingLayout,
  prevX: number,
  nextX: number,
  nextZ: number,
  nowSeconds: number,
): RailCrossingStep {
  const state = railCrossingAt(layout, nowSeconds);
  let blocked = false;
  if (state.barrier >= RAIL_BLOCK_FRACTION) {
    for (const line of [layout.x - layout.armOffsetMeters, layout.x + layout.armOffsetMeters]) {
      const before = prevX - line;
      const after = nextX - line;
      if ((before < 0) !== (after < 0)) blocked = true;
    }
  }
  let hit = false;
  if (state.trainFrontZ !== null && Math.abs(nextX - layout.x) <= RAIL_TRAIN_HALF_WIDTH_METERS + RAIL_CAR_HALF_WIDTH_METERS) {
    const rear = state.trainFrontZ - RAIL_TRAIN_LENGTH_METERS;
    const margin = RAIL_CAR_HALF_WIDTH_METERS;
    if (nextZ >= rear - margin && nextZ <= state.trainFrontZ + margin) hit = true;
  }
  return { blocked, hit };
}

/** Runtime: the layout and the latest answers, for the render feed and the DEV read-out. */
export class RailCrossing {
  constructor(private readonly layout: RailCrossingLayout) {}

  get layoutValue(): RailCrossingLayout {
    return this.layout;
  }

  state(nowSeconds: number): RailCrossingSnapshot {
    return railCrossingAt(this.layout, nowSeconds);
  }

  step(prevX: number, nextX: number, nextZ: number, nowSeconds: number): RailCrossingStep {
    return stepRailCrossing(this.layout, prevX, nextX, nextZ, nowSeconds);
  }
}
