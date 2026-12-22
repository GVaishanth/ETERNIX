import { describe, expect, it } from 'vitest';
import { createVehicleState } from './vehicle';
import { flyUntilLanding } from './airborne';
import { ballisticSecondsToGround, groundUnder, jumpTimeScale, landedVehicle, takeOff } from './playerFlight';
import { VEHICLE_CONFIG } from '../config/vehicleConfig';

const WEST = -Math.PI / 2;
const TOP_SPEED_MPS = 300 / 3.6;
const LIP_GRADE = 0.079;
const LIP_END = { x: 977.8, y: 19.448, z: 800 };

describe('player flight', () => {
  it('takes off at the car speed, along its heading and its climb', () => {
    const car = { ...createVehicleState({ x: 0, y: 0, z: 0 }, 0), speed: 10, lateralSpeed: 0 };
    const flight = takeOff(car, 0, VEHICLE_CONFIG.airDragPerMeter);
    expect(flight.state.vz).toBeCloseTo(10, 9);
    expect(flight.state.vx).toBeCloseTo(0, 9);
    expect(flight.state.vy).toBeCloseTo(0, 9);
  });

  it('carries the lip climb into the launch: a top-speed car leaves the lip climbing', () => {
    const car = { ...createVehicleState(LIP_END, WEST), speed: TOP_SPEED_MPS, lateralSpeed: 0 };
    const flight = takeOff(car, LIP_GRADE, VEHICLE_CONFIG.airDragPerMeter);
    expect(flight.state.vx).toBeLessThan(0);
    expect(flight.state.vy).toBeCloseTo(TOP_SPEED_MPS * Math.sin(Math.atan(LIP_GRADE)), 6);
  });

  it('lands on the highway past the arch at top speed, not on the tunnel floor under the arch', () => {
    const car = { ...createVehicleState(LIP_END, WEST), speed: TOP_SPEED_MPS, lateralSpeed: 0 };
    const flight = takeOff(car, LIP_GRADE, VEHICLE_CONFIG.airDragPerMeter);
    const result = flyUntilLanding(flight.state, flight.dragPerMeter, () => 0, () => null, 30);
    expect(result.landed).toBe(true);
    const range = LIP_END.x - result.state.x;
    // Past the portal (x 800) and on the highway beyond it: the flat-ground range at top speed is roughly 200 to 260 m.
    expect(range).toBeGreaterThan(200);
    expect(range).toBeLessThan(260);
    expect(result.state.x).toBeLessThan(800);
  });

  it('keeps the car on the ground under a flight: the higher of the road and the terrain', () => {
    expect(groundUnder(0, 7.4)).toBe(7.4);
    expect(groundUnder(18.5, 4)).toBe(18.5);
    expect(groundUnder(null, 4)).toBe(4);
    expect(groundUnder(0, null)).toBe(0);
    expect(groundUnder(null, null)).toBeNull();
  });

  it('splits the landing velocity into forward and lateral speed for the car heading', () => {
    const car = createVehicleState({ x: 0, y: 0, z: 0 }, WEST);
    const flight = { x: 0, y: 0, z: 0, vx: -50, vy: -3, vz: 2 };
    const landed = landedVehicle(car, flight, 0);
    expect(landed.speed).toBeCloseTo(50, 9);
    expect(landed.lateralSpeed).toBeCloseTo(2, 9);
    expect(landed.position.y).toBe(0);
  });

  it('runs a jump at 0.5x at takeoff, 0.75x at the midpoint, and 1x at landing, never outside that range', () => {
    expect(jumpTimeScale(0)).toBeCloseTo(0.5, 9);
    expect(jumpTimeScale(0.5)).toBeCloseTo(0.75, 9);
    expect(jumpTimeScale(1)).toBeCloseTo(1, 9);
    let previous = 0;
    for (let p = 0; p <= 1.0001; p += 0.01) {
      const scale = jumpTimeScale(p);
      expect(scale).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(scale).toBeLessThanOrEqual(1 + 1e-9);
      expect(scale).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = scale;
    }
  });

  it('gives the time to ground from a launch, matching the flight model', () => {
    // 19.45 m high, 2.68 m/s up: the flight model lands in about 2.28 s (no drag).
    expect(ballisticSecondsToGround(19.45, 2.68)).toBeCloseTo(2.28, 1);
    expect(ballisticSecondsToGround(0, 0)).toBe(0);
  });
});

