import { describe, expect, it } from 'vitest';
import { TOLL_GATE_REPAIR_DISTANCE_METERS, TOLL_GATE_SLOWDOWN_FACTOR, TollGates, wrapOffset } from './tollGates';
import type { TollGateLayout } from '../world/city/tollGate';
import { tollArmAngle } from '../render/tollGateFeed';

const PERIOD = 6000;
const GATE: TollGateLayout = { id: 'g', streetId: 'H-7-6-M', style: 'wave-canopy', x: 1500, z: 2600, y: 18.5, halfWidthMeters: 10 };

/** The state of the single gate these tests use. */
function only(gates: TollGates) {
  const state = gates.states()[0];
  if (!state) throw new Error('no gate');
  return state;
}

/** Drives a car east (or west) along z through the gate and returns the factors and the final state. */
function drive(gates: TollGates, fromX: number, toX: number, z: number, stepMeters = 0.5, startSeconds = 0) {
  const factors: number[] = [];
  const dir = Math.sign(toX - fromX);
  let t = startSeconds;
  for (let x = fromX; dir > 0 ? x < toX : x > toX; x += dir * stepMeters) {
    t += 1 / 60;
    factors.push(gates.step(x, z, x + dir * stepMeters, z, t));
  }
  return { factors, t };
}

describe('wrapOffset', () => {
  it('returns the shortest signed offset on the torus', () => {
    expect(wrapOffset(10, PERIOD)).toBe(10);
    expect(wrapOffset(PERIOD - 10, PERIOD)).toBeCloseTo(-10, 9);
    expect(wrapOffset(-PERIOD + 10, PERIOD)).toBeCloseTo(10, 9);
  });
});

describe('TollGates', () => {
  it('breaks once when the car drives east across the gate, and slows the car on that step only', () => {
    const gates = new TollGates([GATE], PERIOD);
    const { factors } = drive(gates, 1480, 1520, GATE.z);
    const breaks = factors.filter((f) => f !== 1);
    expect(breaks).toEqual([TOLL_GATE_SLOWDOWN_FACTOR]);
    expect(only(gates).brokenAtSeconds).not.toBeNull();
  });

  it('breaks the gate when the car drives west across it too', () => {
    const gates = new TollGates([GATE], PERIOD);
    const { factors } = drive(gates, 1520, 1480, GATE.z);
    expect(factors.filter((f) => f !== 1)).toHaveLength(1);
  });

  it('does not break for a car that passes beside the road, past the edge and its margin', () => {
    const gates = new TollGates([GATE], PERIOD);
    const { factors } = drive(gates, 1480, 1520, GATE.z + GATE.halfWidthMeters + 5);
    expect(factors.every((f) => f === 1)).toBe(true);
    expect(only(gates).brokenAtSeconds).toBeNull();
  });

  it('breaks at the car crossing, not before, and records that time', () => {
    const gates = new TollGates([GATE], PERIOD);
    gates.step(1490, GATE.z, 1490.5, GATE.z, 1);
    expect(only(gates).brokenAtSeconds).toBeNull();
    gates.step(1499.8, GATE.z, 1500.3, GATE.z, 2.5);
    expect(only(gates).brokenAtSeconds).toBe(2.5);
  });

  it('counts a crossing that wraps across the period boundary, at the copy of the gate nearest the car', () => {
    const gates = new TollGates([GATE], PERIOD);
    const factor = gates.step(GATE.x + PERIOD - 0.4, GATE.z, GATE.x + PERIOD + 0.4, GATE.z, 3);
    expect(factor).toBe(TOLL_GATE_SLOWDOWN_FACTOR);
  });

  it('ignores a step that jumps far from the gate, so a teleport cannot break it', () => {
    const gates = new TollGates([GATE], PERIOD);
    const factor = gates.step(GATE.x - 500, GATE.z, GATE.x + 500, GATE.z, 1);
    expect(factor).toBe(1);
    expect(only(gates).brokenAtSeconds).toBeNull();
  });

  it('reset restores a broken gate to standing', () => {
    const gates = new TollGates([GATE], PERIOD);
    drive(gates, 1480, 1520, GATE.z);
    gates.reset();
    expect(only(gates).brokenAtSeconds).toBeNull();
  });

  it('breaks only the gate the car drives through, and leaves the other gates standing', () => {
    const far: TollGateLayout = { ...GATE, id: 'far', streetId: 'H-15-6', style: 'sunset-gantry', x: 2500 };
    const gates = new TollGates([GATE, far], PERIOD);
    const { factors } = drive(gates, 1480, 1520, GATE.z);
    expect(factors.filter((f) => f !== 1)).toEqual([TOLL_GATE_SLOWDOWN_FACTOR]);
    const [near, other] = gates.states();
    expect(near?.brokenAtSeconds).not.toBeNull();
    expect(other?.brokenAtSeconds).toBeNull();
  });

  it('breaks the far gate on its own when the car crosses that one, and the first gate stays as it was', () => {
    const far: TollGateLayout = { ...GATE, id: 'far', streetId: 'H-15-6', style: 'sunset-gantry', x: 2500 };
    const gates = new TollGates([GATE, far], PERIOD);
    const { factors } = drive(gates, 2480, 2520, GATE.z);
    expect(factors.filter((f) => f !== 1)).toHaveLength(1);
    const [near, other] = gates.states();
    expect(near?.brokenAtSeconds).toBeNull();
    expect(other?.brokenAtSeconds).not.toBeNull();
  });

  it('keeps gates eight blocks apart from breaking each other, and repairs each on its own distance', () => {
    const far: TollGateLayout = { ...GATE, id: 'far', streetId: 'H-15-6', style: 'sunset-gantry', x: GATE.x + 8 * 200 };
    const gates = new TollGates([GATE, far], PERIOD);
    drive(gates, 1480, 1520, GATE.z);
    // The car is now 1600 m from the far gate: the far gate was never broken, and the near gate is still close.
    gates.step(GATE.x + 900, GATE.z, GATE.x + 900.5, GATE.z, 10);
    expect(gates.states()[0]?.brokenAtSeconds).not.toBeNull();
    // Five blocks from the near gate, it repairs, while the far gate stays as it was.
    gates.step(GATE.x + TOLL_GATE_REPAIR_DISTANCE_METERS, GATE.z, GATE.x + TOLL_GATE_REPAIR_DISTANCE_METERS + 0.5, GATE.z, 11);
    expect(gates.states()[0]?.brokenAtSeconds).toBeNull();
    expect(gates.states()[1]?.brokenAtSeconds).toBeNull();
  });

  it('repairs every gate once the car is five blocks away, so the next entry breaks them again', () => {
    const gates = new TollGates([GATE], PERIOD);
    drive(gates, 1480, 1520, GATE.z);
    expect(only(gates).brokenAtSeconds).not.toBeNull();
    // Still close: no repair.
    gates.step(GATE.x + 900, GATE.z, GATE.x + 900.5, GATE.z, 10);
    expect(only(gates).brokenAtSeconds).not.toBeNull();
    // Five blocks (1000 m) away: repaired.
    gates.step(GATE.x + TOLL_GATE_REPAIR_DISTANCE_METERS, GATE.z, GATE.x + TOLL_GATE_REPAIR_DISTANCE_METERS + 0.5, GATE.z, 11);
    expect(only(gates).brokenAtSeconds).toBeNull();
    // Driving back through the gate breaks it again, with one slowdown.
    const { factors } = drive(gates, 1480, 1520, GATE.z, 0.5, 12);
    expect(factors.filter((f) => f !== 1)).toEqual([TOLL_GATE_SLOWDOWN_FACTOR]);
    expect(only(gates).brokenAtSeconds).not.toBeNull();
  });

  it('keeps a finite world (a huge period) working with plain distances', () => {
    const gates = new TollGates([GATE], 1e9);
    const { factors } = drive(gates, 1480, 1520, GATE.z);
    expect(factors.filter((f) => f !== 1)).toHaveLength(1);
  });
});

describe('tollArmAngle', () => {
  it('is level while the gate stands, snaps up, then settles near the lifted angle', () => {
    expect(tollArmAngle(0)).toBeCloseTo(0, 9);
    expect(tollArmAngle(-1)).toBe(0);
    expect(tollArmAngle(0.35)).toBeGreaterThan(0.5);
    expect(tollArmAngle(0.7)).toBeGreaterThan(1.4);
    expect(Math.abs(tollArmAngle(5) - 1.45)).toBeLessThan(0.01);
  });
});
