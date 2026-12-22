/**
 * Pure joystick geometry. The joystick steers, so only the horizontal deflection is used as the steer value. The knob
 * still follows the finger in two dimensions on screen, but the vertical part does not change the car.
 *
 * Deflection is measured against the base radius and clamped to 1, so a finger that moves beyond the visible base gives
 * full steering and keeps it, rather than releasing. The dead zone removes resting noise. Outside the dead zone the value
 * is rescaled so it starts at 0 and reaches 1 at full deflection, with no jump at the edge of the dead zone.
 */

export interface JoystickReading {
  /** Steer value in -1..1, the same scale as the keyboard steer (-1 full left, +1 full right). */
  readonly steer: number;
  /** Knob offset from the base centre, CSS px, clamped to the base radius. */
  readonly knobX: number;
  readonly knobY: number;
}

/** Clamps to the closed range [lo, hi]. Non-finite input reads as lo. */
export function clampRange(value: number, lo: number, hi: number): number {
  if (!Number.isFinite(value)) return lo;
  return Math.min(hi, Math.max(lo, value));
}

/**
 * Reads the joystick at a pointer position.
 * @param dx pointer x minus base centre x, CSS px
 * @param dy pointer y minus base centre y, CSS px
 * @param radiusPx base radius, CSS px
 * @param deadZone fraction of the radius that reads as zero, 0..1 (values outside are clamped into 0..0.99)
 */
export function joystickReading(dx: number, dy: number, radiusPx: number, deadZone: number): JoystickReading {
  if (!(radiusPx > 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) {
    return { steer: 0, knobX: 0, knobY: 0 };
  }
  const distance = Math.hypot(dx, dy);
  const scale = distance > radiusPx ? radiusPx / distance : 1;
  const knobX = dx * scale;
  const knobY = dy * scale;
  // Steer reads the raw horizontal offset, not the knob, so a finger beyond the rim keeps full steer even when it is also
  // far above or below the base.
  const deflection = clampRange(dx / radiusPx, -1, 1);
  const dz = clampRange(deadZone, 0, 0.99);
  const magnitude = Math.abs(deflection);
  const rescaled = magnitude <= dz ? 0 : (magnitude - dz) / (1 - dz);
  const steer = rescaled === 0 ? 0 : deflection < 0 ? -rescaled : rescaled;
  return { steer, knobX, knobY };
}
