import type { InputState } from '../../core/types';
import { joystickReading } from './touchMath';

/**
 * Pointer ownership for the touch driving controls. Pure: no DOM, no timers. The UI forwards pointer events here, and the
 * input controller reads the holds once per frame.
 *
 * Rules:
 *  - A pointer owns at most one control, and a control is owned by at most one pointer. A second pointer on an owned
 *    control is refused, so one thumb cannot hijack the other's control.
 *  - Releasing or cancelling a pointer releases only the control that pointer owns. Other pointers are unaffected.
 *  - Events from a pointer that owns nothing are ignored, so a late pointerup after releaseAll() does nothing.
 *  - Nothing is held unless enabled. releaseAll() clears every hold. It runs on blur, tab hiding, pause, overlays,
 *    layout changes and unmount, so a lost pointerup cannot leave a control stuck on.
 *
 * Keyboard operation of the pedals uses the same API with a pseudo-pointer key (`key:Space`), so both sources share one
 * ownership table.
 */

export type HoldControl = 'steer' | 'throttle' | 'brake' | 'handbrake';

/** Pointer key: `pointer:<id>` for a touch pointer, `key:<code>` for a keyboard operation of a pedal. */
export type PointerKey = string;

export function touchPointerKey(pointerId: number): PointerKey {
  return `pointer:${pointerId}`;
}

export function keyboardPointerKey(code: string): PointerKey {
  return `key:${code}`;
}

/** Geometry of the joystick base at the moment the pointer goes down. Centre and radius in CSS px. */
export interface JoystickBase {
  readonly centreX: number;
  readonly centreY: number;
  readonly radiusPx: number;
}

/** The holds the input controller reads. `steer` is analog (-1..1). The pedals are on or off. */
export interface TouchHolds {
  readonly steer: number;
  readonly throttle: boolean;
  readonly brake: boolean;
  readonly handbrake: boolean;
}

export const NO_TOUCH_HOLDS: TouchHolds = { steer: 0, throttle: false, brake: false, handbrake: false };

/** Result of a joystick move: the new steer value and the knob offset to draw. */
export interface JoystickSample {
  readonly steer: number;
  readonly knobX: number;
  readonly knobY: number;
}

interface SteerSession {
  readonly base: JoystickBase;
  readonly deadZone: number;
  steer: number;
}

export class TouchControlState {
  private enabled = false;
  private readonly owners = new Map<PointerKey, HoldControl>();
  private readonly holders = new Map<HoldControl, PointerKey>();
  private steerSession: SteerSession | null = null;
  private membershipVersion = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly steerDeadZone: number) {}

  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Subscribes to changes of who holds what (press, release, enable, releaseAll). The UI reads the pressed state through
   * this, so a release made outside the UI, such as a blur, updates the drawn state. Joystick moves do not notify.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** A number that changes whenever a subscriber must re-read the state. Used with useSyncExternalStore. */
  readonly getVersion = (): number => this.membershipVersion;

  private changed(): void {
    this.membershipVersion += 1;
    for (const listener of this.listeners) listener();
  }

  /** True while a pointer (or keyboard operation) holds this control. */
  holding(control: HoldControl): boolean {
    return this.holders.has(control);
  }

  /**
   * Turns the controls on or off. Turning them off releases everything, so a control cannot stay held through a pause, a
   * load, or an overlay.
   */
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) this.releaseAll();
    this.changed();
  }

  /**
   * Takes a control for a pointer. Returns false when the controls are off, the pointer already owns a control, or the
   * control is taken by another pointer. A joystick press needs its base geometry so later moves can be read.
   */
  press(key: PointerKey, control: HoldControl, base?: JoystickBase): boolean {
    if (!this.enabled) return false;
    if (this.owners.has(key)) return false;
    if (this.holders.has(control)) return false;
    if (control === 'steer') {
      if (!base || !(base.radiusPx > 0)) return false;
      this.steerSession = { base, deadZone: this.steerDeadZone, steer: 0 };
    }
    this.owners.set(key, control);
    this.holders.set(control, key);
    this.changed();
    return true;
  }

  /**
   * Moves a pointer. Only the steer owner has an effect. Returns the new joystick sample, or null if the pointer does not
   * own the joystick.
   */
  move(key: PointerKey, clientX: number, clientY: number): JoystickSample | null {
    if (this.owners.get(key) !== 'steer' || !this.steerSession) return null;
    const { base, deadZone } = this.steerSession;
    const reading = joystickReading(clientX - base.centreX, clientY - base.centreY, base.radiusPx, deadZone);
    this.steerSession.steer = reading.steer;
    return { steer: reading.steer, knobX: reading.knobX, knobY: reading.knobY };
  }

  /**
   * Releases the control this pointer owns. Returns the released control, or null if the pointer owned nothing. Used for
   * pointerup, pointercancel and lost capture alike. Calling it twice is harmless.
   */
  release(key: PointerKey): HoldControl | null {
    const control = this.owners.get(key);
    if (!control) return null;
    this.owners.delete(key);
    this.holders.delete(control);
    if (control === 'steer') this.steerSession = null;
    this.changed();
    return control;
  }

  /** Releases every control, whatever pointer holds it. */
  releaseAll(): void {
    const had = this.owners.size > 0;
    this.owners.clear();
    this.holders.clear();
    this.steerSession = null;
    if (had) this.changed();
  }

  /** Which control a pointer owns, for the UI to draw its pressed state. */
  controlOf(key: PointerKey): HoldControl | null {
    return this.owners.get(key) ?? null;
  }

  /** Current holds. Steer is 0 when the joystick is not held. */
  holds(): TouchHolds {
    return {
      steer: this.steerSession ? this.steerSession.steer : 0,
      throttle: this.holders.has('throttle'),
      brake: this.holders.has('brake'),
      handbrake: this.holders.has('handbrake'),
    };
  }

  /** Human-readable holds for the diagnostics panel. Empty when nothing is held. */
  labels(): string[] {
    const out: string[] = [];
    const h = this.holds();
    if (this.holders.has('steer')) out.push(`touch:steer ${h.steer.toFixed(2)}`);
    if (h.throttle) out.push('touch:throttle');
    if (h.brake) out.push('touch:brake');
    if (h.handbrake) out.push('touch:handbrake');
    return out;
  }
}

/**
 * Merges the keyboard intent and the touch holds into one driver intent. Steer is the sum, clamped, so holding the
 * keyboard left and the joystick right cancels out. Pedals are on when either source holds them. With no touch holds the
 * result equals the keyboard intent exactly, which keeps desktop input unchanged.
 */
export function mergeDriverIntent(keys: InputState, touch: TouchHolds): InputState {
  if (touch.steer === 0 && !touch.throttle && !touch.brake && !touch.handbrake) return keys;
  return {
    steer: Math.min(1, Math.max(-1, keys.steer + touch.steer)),
    throttle: keys.throttle > 0 || touch.throttle ? 1 : 0,
    brake: keys.brake > 0 || touch.brake ? 1 : 0,
    handbrake: keys.handbrake > 0 || touch.handbrake ? 1 : 0,
  };
}

/**
 * Guards against a repeated activation of the same action within a short window. Pure: the caller passes the time.
 * Used for UI actions when the input is touch, so a double tap does not toggle pause twice.
 */
export class ActionRepeatGuard {
  private readonly last = new Map<string, number>();

  constructor(private readonly windowMs: number) {}

  /** True when the action may run now. Records the time when it does. */
  accept(action: string, nowMs: number): boolean {
    const previous = this.last.get(action);
    if (previous !== undefined && nowMs - previous < this.windowMs) return false;
    this.last.set(action, nowMs);
    return true;
  }
}
