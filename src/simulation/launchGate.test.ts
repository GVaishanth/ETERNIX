import { describe, expect, it } from 'vitest';
import { flightEntersSolid } from './launchGate';
import { takeOff } from './playerFlight';
import { createVehicleState } from './vehicle';

// A synthetic wall: x from 800 to 1000, up to 13 m, the way the arch blocks a flight.
const wall = (x: number, y: number): boolean => x > 800 && x < 1000 && y < 13;

function launch(speedMps: number, startX: number, startY: number, pitchGrade: number) {
  const state = { ...createVehicleState({ x: startX, y: startY, z: 0 }, -Math.PI / 2), speed: speedMps, lateralSpeed: 0 };
  return takeOff(state, pitchGrade, 0.0004).state;
}

describe('launch gate', () => {
  it('a flight that never enters the solid is not refused', () => {
    const flight = launch(30, 1200, 27, 0.079);
    expect(flightEntersSolid(flight, 0.0004, () => false, 0)).toBe(false);
  });

  it('a flight that comes down inside the solid is refused', () => {
    const flight = launch(8, 880, 27, 0.079);
    expect(flightEntersSolid(flight, 0.0004, wall, 0)).toBe(true);
  });

  it('a flight that clears the solid and lands beyond it is not refused', () => {
    // Starts above the wall's top and carries past its far side before it comes down.
    const flight = launch(40, 880, 27, 0.079);
    expect(flightEntersSolid(flight, 0.0004, wall, 0)).toBe(false);
  });
});
