import { describe, expect, it } from 'vitest';
import { clampRange, joystickReading } from './touchMath';

const RADIUS = 80;
const DEAD = 0.12;

describe('joystick geometry', () => {
  it('reads zero at the centre and inside the dead zone', () => {
    expect(joystickReading(0, 0, RADIUS, DEAD).steer).toBe(0);
    expect(joystickReading(RADIUS * 0.1, 0, RADIUS, DEAD).steer).toBe(0);
    expect(joystickReading(-RADIUS * 0.12, 30, RADIUS, DEAD).steer).toBe(0);
  });

  it('reads full left and full right at the rim, and full steer beyond it', () => {
    expect(joystickReading(RADIUS, 0, RADIUS, DEAD).steer).toBeCloseTo(1, 12);
    expect(joystickReading(-RADIUS, 0, RADIUS, DEAD).steer).toBeCloseTo(-1, 12);
    expect(joystickReading(RADIUS * 3, 0, RADIUS, DEAD).steer).toBeCloseTo(1, 12);
    expect(joystickReading(-RADIUS * 5, 0, RADIUS, DEAD).steer).toBeCloseTo(-1, 12);
  });

  it('rescales past the dead zone so the value starts at 0 and has no jump at its edge', () => {
    const justOutside = joystickReading(RADIUS * (DEAD + 1e-6), 0, RADIUS, DEAD).steer;
    expect(justOutside).toBeCloseTo(0, 4);
    expect(joystickReading(RADIUS * 0.5, 0, RADIUS, DEAD).steer).toBeCloseTo((0.5 - DEAD) / (1 - DEAD), 12);
  });

  it('is monotonic in deflection, so partial input gives partial steer', () => {
    let previous = -Infinity;
    for (let x = -RADIUS; x <= RADIUS; x += 2) {
      const steer = joystickReading(x, 0, RADIUS, DEAD).steer;
      expect(steer).toBeGreaterThanOrEqual(previous - 1e-12);
      previous = steer;
    }
  });

  it('steers from the horizontal part only, so a vertical push does not turn the car', () => {
    expect(joystickReading(0, RADIUS, RADIUS, DEAD).steer).toBe(0);
    expect(joystickReading(0, -RADIUS, RADIUS, DEAD).steer).toBe(0);
  });

  it('keeps the knob on the rim when the finger is outside the base', () => {
    const far = joystickReading(300, 400, RADIUS, DEAD);
    expect(Math.hypot(far.knobX, far.knobY)).toBeCloseTo(RADIUS, 9);
    const near = joystickReading(10, 5, RADIUS, DEAD);
    expect(near.knobX).toBeCloseTo(10, 9);
    expect(near.knobY).toBeCloseTo(5, 9);
  });

  it('honours a configurable dead zone, and zero means no dead zone', () => {
    expect(joystickReading(RADIUS * 0.05, 0, RADIUS, 0).steer).toBeCloseTo(0.05, 12);
    expect(joystickReading(RADIUS * 0.3, 0, RADIUS, 0.5).steer).toBe(0);
  });

  it('is safe for a degenerate base or non-finite input', () => {
    expect(joystickReading(10, 10, 0, DEAD)).toEqual({ steer: 0, knobX: 0, knobY: 0 });
    expect(joystickReading(Number.NaN, 0, RADIUS, DEAD).steer).toBe(0);
    expect(clampRange(Number.NaN, -1, 1)).toBe(-1);
  });
});
