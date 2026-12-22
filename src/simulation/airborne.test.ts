import { describe, expect, it } from 'vitest';
import { GRAVITY_MPS2, flyUntilLanding, launchVelocity, stepFlight, type FlightState } from './airborne';
import { VEHICLE_CONFIG } from '../config/vehicleConfig';

const drag = VEHICLE_CONFIG.airDragPerMeter;

function from(height: number, speed: number, pitch: number): FlightState {
  const v = launchVelocity(speed, pitch, 1, 0);
  return { x: 0, y: height, z: 0, vx: v.vx, vy: v.vy, vz: v.vz };
}

describe('airborne flight', () => {
  it('a flat launch with no drag lands at the textbook range v*sqrt(2h/g)', () => {
    const r = flyUntilLanding(from(18.5, 20, 0), 0, () => 0, () => null, 20);
    const analytic = 20 * Math.sqrt((2 * 18.5) / GRAVITY_MPS2);
    expect(r.landed).toBe(true);
    expect(Math.abs(r.state.x - analytic)).toBeLessThan(0.05);
  });

  it('drag shortens the flight', () => {
    const none = flyUntilLanding(from(18.5, 83, 0), 0, () => 0, () => null, 20);
    const real = flyUntilLanding(from(18.5, 83, 0), drag, () => 0, () => null, 20);
    expect(real.state.x).toBeLessThan(none.state.x);
  });

  it('a top-speed car on a shallow lip lands past the portal, and a slow car does not', () => {
    const pitch = (5 * Math.PI) / 180;
    const fast = flyUntilLanding(from(18.5, 83, pitch), drag, () => 0, () => null, 20);
    const slow = flyUntilLanding(from(18.5, 42, pitch), drag, () => 0, () => null, 20);
    expect(fast.landed).toBe(true);
    expect(fast.state.x).toBeGreaterThan(200);
    expect(slow.state.x).toBeLessThan(fast.state.x);
  });

  it('stepFlight keeps the car on a falling arc', () => {
    const s = stepFlight(from(10, 0, 0), 0.1, 0);
    expect(s.y).toBeLessThan(10);
    expect(s.vy).toBeLessThan(0);
  });
});
