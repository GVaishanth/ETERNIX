/**
 * Tuning for the touch driving controls (src/input/touch). Layout and feel only. None of these values reach the vehicle
 * model: the joystick and pedals feed the same InputState fields as the keyboard, and the vehicle formulas are unchanged.
 */
export const TOUCH_CONFIG = {
  /** Fraction of the joystick radius inside which steering reads as zero. Resting thumbs do not steer. */
  joystickDeadZone: 0.12,
  /** Joystick base diameter bounds, CSS px. The base is sized from the shorter screen side. */
  joystickMinPx: 120,
  joystickMaxPx: 176,
  /** Throttle diameter bounds, CSS px. Brake and handbrake are derived from it. */
  throttleMinPx: 88,
  throttleMaxPx: 128,
  /** Smallest size a pedal may be scaled down to when the screen is narrow. Below this the layout reports fits: false. */
  minTargetPx: 56,
  /** Gap between the controls and the screen edge (added to any safe-area inset), CSS px. */
  edgeMarginPx: 14,
  /** Gap between neighbouring controls, CSS px. */
  gapPx: 10,
  /**
   * A second press of the same UI action within this window is ignored when the input is touch. It stops a double tap on
   * Pause from pausing and resuming in one gesture. Keyboard and mouse input are not affected.
   */
  actionRepeatGuardMs: 250,
} as const;
