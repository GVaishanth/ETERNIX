import { describe, expect, it } from 'vitest';
import {
  RAIL_ARM_MOVE_SECONDS,
  RAIL_CYCLE_SECONDS,
  RAIL_TRAIN_START_SECONDS,
  RAIL_WARNING_LEAD_SECONDS,
  clearSeconds,
  railCrossingAt,
  stepRailCrossing,
  trainFrontZ,
  type RailCrossingLayout,
} from './railCrossing';

const LAYOUT: RailCrossingLayout = { x: 5000, z: 300, roadHalfWidthMeters: 13.8, trackHalfLengthMeters: 70, armOffsetMeters: 8 };
const LOWER_START = RAIL_TRAIN_START_SECONDS - RAIL_WARNING_LEAD_SECONDS;

describe('railCrossingAt', () => {
  it('is open and dark with no train before the warning', () => {
    const s = railCrossingAt(LAYOUT, 5);
    expect(s.barrier).toBe(0);
    expect(s.warning).toBe(false);
    expect(s.trainFrontZ).toBeNull();
  });

  it('starts the warning and lowers the arms before the train reaches the highway', () => {
    const start = railCrossingAt(LAYOUT, LOWER_START + 0.01);
    expect(start.warning).toBe(true);
    expect(start.barrier).toBeLessThan(0.05);
    const half = railCrossingAt(LAYOUT, LOWER_START + RAIL_ARM_MOVE_SECONDS / 2);
    expect(half.barrier).toBeCloseTo(0.5, 2);
    const down = railCrossingAt(LAYOUT, LOWER_START + RAIL_ARM_MOVE_SECONDS + 0.01);
    expect(down.barrier).toBe(1);
  });

  it('keeps the arms down while the train is on the highway, then lifts them after it clears', () => {
    const clear = clearSeconds(LAYOUT);
    expect(railCrossingAt(LAYOUT, clear - 0.5).barrier).toBe(1);
    expect(railCrossingAt(LAYOUT, clear + RAIL_ARM_MOVE_SECONDS / 2).barrier).toBeCloseTo(0.5, 2);
    expect(railCrossingAt(LAYOUT, clear + RAIL_ARM_MOVE_SECONDS + 0.5).barrier).toBe(0);
  });

  it('gives the train a front that moves along z, across the highway, and then leaves the track', () => {
    const a = trainFrontZ(LAYOUT, RAIL_TRAIN_START_SECONDS + 1);
    const b = trainFrontZ(LAYOUT, RAIL_TRAIN_START_SECONDS + 2);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect((b as number) - (a as number)).toBeCloseTo(20, 6);
    expect(trainFrontZ(LAYOUT, RAIL_CYCLE_SECONDS - 1)).toBeNull();
  });

  it('repeats every cycle', () => {
    const t = LOWER_START + 0.7;
    expect(railCrossingAt(LAYOUT, t + RAIL_CYCLE_SECONDS).barrier).toBeCloseTo(railCrossingAt(LAYOUT, t).barrier, 9);
  });
});

describe('stepRailCrossing', () => {
  const closedTime = LOWER_START + RAIL_ARM_MOVE_SECONDS + 1;

  it('blocks a car that drives across an arm line while the barrier is down', () => {
    const r = stepRailCrossing(LAYOUT, LAYOUT.x - 8.5, LAYOUT.x - 7.5, LAYOUT.z, closedTime);
    expect(r.blocked).toBe(true);
  });

  it('lets the car through while the barrier is up', () => {
    const r = stepRailCrossing(LAYOUT, LAYOUT.x - 8.5, LAYOUT.x - 7.5, LAYOUT.z, 5);
    expect(r.blocked).toBe(false);
  });

  it('hits a car on the track while the train passes', () => {
    const front = trainFrontZ(LAYOUT, RAIL_TRAIN_START_SECONDS + 3) as number;
    const r = stepRailCrossing(LAYOUT, LAYOUT.x, LAYOUT.x, front - 10, RAIL_TRAIN_START_SECONDS + 3);
    expect(r.hit).toBe(true);
  });

  it('does not hit a car beside the track, outside the train width', () => {
    const front = trainFrontZ(LAYOUT, RAIL_TRAIN_START_SECONDS + 3) as number;
    const r = stepRailCrossing(LAYOUT, LAYOUT.x + 6, LAYOUT.x + 6, front - 10, RAIL_TRAIN_START_SECONDS + 3);
    expect(r.hit).toBe(false);
  });
});
