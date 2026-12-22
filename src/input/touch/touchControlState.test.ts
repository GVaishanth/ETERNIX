import { describe, expect, it } from 'vitest';
import {
  ActionRepeatGuard,
  keyboardPointerKey,
  mergeDriverIntent,
  NO_TOUCH_HOLDS,
  TouchControlState,
  touchPointerKey,
  type JoystickBase,
} from './touchControlState';

const BASE: JoystickBase = { centreX: 100, centreY: 500, radiusPx: 80 };
const DEAD = 0.12;

function enabled(): TouchControlState {
  const state = new TouchControlState(DEAD);
  state.setEnabled(true);
  return state;
}

const A = touchPointerKey(1);
const B = touchPointerKey(2);
const C = touchPointerKey(3);

describe('touch pointer ownership', () => {
  it('holds nothing by default, and refuses every press until the controls are enabled (loading gate)', () => {
    const state = new TouchControlState(DEAD);
    expect(state.isEnabled).toBe(false);
    expect(state.press(A, 'throttle')).toBe(false);
    expect(state.press(A, 'steer', BASE)).toBe(false);
    expect(state.holds()).toEqual(NO_TOUCH_HOLDS);
  });

  it('holds a pedal while its pointer is down, and releases it on pointerup', () => {
    const state = enabled();
    expect(state.press(A, 'throttle')).toBe(true);
    expect(state.holds().throttle).toBe(true);
    expect(state.release(A)).toBe('throttle');
    expect(state.holds().throttle).toBe(false);
  });

  it('lets two pointers hold different controls at once (steer while accelerating or braking)', () => {
    const state = enabled();
    expect(state.press(A, 'steer', BASE)).toBe(true);
    expect(state.press(B, 'throttle')).toBe(true);
    state.move(A, BASE.centreX + 40, BASE.centreY);
    const holds = state.holds();
    expect(holds.throttle).toBe(true);
    expect(holds.steer).toBeGreaterThan(0.3);
  });

  it('refuses a second pointer on an owned control, so one thumb cannot take the other control', () => {
    const state = enabled();
    expect(state.press(A, 'brake')).toBe(true);
    expect(state.press(B, 'brake')).toBe(false);
    expect(state.controlOf(B)).toBeNull();
  });

  it('refuses a second control for the same pointer', () => {
    const state = enabled();
    expect(state.press(A, 'throttle')).toBe(true);
    expect(state.press(A, 'brake')).toBe(false);
    expect(state.holds()).toEqual({ steer: 0, throttle: true, brake: false, handbrake: false });
  });

  it('releasing one pointer never releases another pointer’s control', () => {
    const state = enabled();
    state.press(A, 'steer', BASE);
    state.press(B, 'throttle');
    state.move(A, BASE.centreX - 60, BASE.centreY);
    expect(state.release(B)).toBe('throttle');
    expect(state.holds().throttle).toBe(false);
    expect(state.holds().steer).toBeLessThan(-0.5);
    expect(state.controlOf(A)).toBe('steer');
  });

  it('ignores events from a pointer that owns nothing (a late pointerup after releaseAll does nothing)', () => {
    const state = enabled();
    state.press(A, 'handbrake');
    state.releaseAll();
    expect(state.release(A)).toBeNull();
    expect(state.move(A, 0, 0)).toBeNull();
    expect(state.press(C, 'handbrake')).toBe(true);
    expect(state.release(A)).toBeNull();
    expect(state.holds().handbrake).toBe(true);
  });

  it('treats a repeated release as harmless', () => {
    const state = enabled();
    state.press(A, 'throttle');
    expect(state.release(A)).toBe('throttle');
    expect(state.release(A)).toBeNull();
  });
});

describe('press-and-hold and cancellation', () => {
  it('keeps a pedal held while the finger moves; only the pointer lifting releases it', () => {
    const state = enabled();
    state.press(A, 'brake');
    // Moves are not reported for a pedal. Holding it does not depend on position.
    expect(state.move(A, 5000, 5000)).toBeNull();
    expect(state.holds().brake).toBe(true);
  });

  it('cancellation (pointercancel, lost capture) releases exactly like pointerup', () => {
    const state = enabled();
    state.press(A, 'throttle');
    expect(state.release(A)).toBe('throttle');
    expect(state.holds()).toEqual(NO_TOUCH_HOLDS);
  });

  it('a joystick that is cancelled returns to zero steer, with no lingering movement', () => {
    const state = enabled();
    state.press(A, 'steer', BASE);
    state.move(A, BASE.centreX + 70, BASE.centreY);
    expect(state.holds().steer).toBeGreaterThan(0.8);
    state.release(A);
    expect(state.holds().steer).toBe(0);
    expect(state.holding('steer')).toBe(false);
  });

  it('a pointer that leaves the joystick base keeps full steer at the rim, not a release', () => {
    const state = enabled();
    state.press(A, 'steer', BASE);
    const sample = state.move(A, BASE.centreX + 500, BASE.centreY + 300);
    expect(sample?.steer).toBeCloseTo(1, 12);
    expect(state.holding('steer')).toBe(true);
    expect(state.holds().steer).toBeCloseTo(1, 12);
  });

  it('partial deflection gives partial steer, and a resting finger gives none', () => {
    const state = enabled();
    state.press(A, 'steer', BASE);
    expect(state.move(A, BASE.centreX + 4, BASE.centreY)?.steer).toBe(0);
    const half = state.move(A, BASE.centreX + 40, BASE.centreY);
    expect(half?.steer).toBeGreaterThan(0.3);
    expect(half?.steer).toBeLessThan(0.5);
    expect(state.move(A, BASE.centreX - 40, BASE.centreY)?.steer).toBeLessThan(-0.3);
  });

  it('refuses a joystick press without base geometry, and a second joystick pointer', () => {
    const state = enabled();
    expect(state.press(A, 'steer')).toBe(false);
    expect(state.press(A, 'steer', BASE)).toBe(true);
    expect(state.press(B, 'steer', BASE)).toBe(false);
  });
});

describe('gating and cleanup', () => {
  it('releases everything when the controls are disabled (pause, overlay, leaving the game)', () => {
    const state = enabled();
    state.press(A, 'steer', BASE);
    state.press(B, 'throttle');
    state.press(C, 'brake');
    state.setEnabled(false);
    expect(state.holds()).toEqual(NO_TOUCH_HOLDS);
    expect(state.press(A, 'throttle')).toBe(false);
  });

  it('releases everything on releaseAll (blur, tab hidden, layout change, unmount)', () => {
    const state = enabled();
    state.press(A, 'throttle');
    state.press(B, 'handbrake');
    state.releaseAll();
    expect(state.holds()).toEqual(NO_TOUCH_HOLDS);
    expect(state.labels()).toEqual([]);
  });

  it('keeps keyboard operation of a pedal on the same ownership table as touch', () => {
    const state = enabled();
    expect(state.press(keyboardPointerKey('Space'), 'handbrake')).toBe(true);
    expect(state.press(A, 'handbrake')).toBe(false);
    expect(state.release(keyboardPointerKey('Space'))).toBe('handbrake');
    expect(state.press(A, 'handbrake')).toBe(true);
  });
});

describe('subscriptions (the pressed state follows every change)', () => {
  it('notifies on press, release, enable, and releaseAll, and not on a joystick move', () => {
    const state = new TouchControlState(DEAD);
    let calls = 0;
    const off = state.subscribe(() => {
      calls += 1;
    });
    const v0 = state.getVersion();
    state.setEnabled(true);
    expect(calls).toBeGreaterThan(0);
    state.press(A, 'steer', BASE);
    const afterPress = calls;
    state.move(A, BASE.centreX + 30, BASE.centreY);
    expect(calls).toBe(afterPress);
    state.release(A);
    expect(calls).toBeGreaterThan(afterPress);
    expect(state.getVersion()).toBeGreaterThan(v0);
    off();
    const before = calls;
    state.setEnabled(false);
    expect(calls).toBe(before);
  });

  it('does not notify when releaseAll finds nothing held', () => {
    const state = enabled();
    let calls = 0;
    state.subscribe(() => {
      calls += 1;
    });
    state.releaseAll();
    expect(calls).toBe(0);
  });
});

describe('labels for diagnostics', () => {
  it('lists each held touch control, and nothing when idle', () => {
    const state = enabled();
    expect(state.labels()).toEqual([]);
    state.press(A, 'throttle');
    state.press(B, 'steer', BASE);
    state.move(B, BASE.centreX + 40, BASE.centreY);
    expect(state.labels()).toEqual(['touch:steer 0.43', 'touch:throttle']);
  });
});

describe('mergeDriverIntent (desktop input is unchanged)', () => {
  const keys = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };

  it('returns the keyboard intent object itself when no touch holds exist', () => {
    expect(mergeDriverIntent(keys, NO_TOUCH_HOLDS)).toBe(keys);
  });

  it('adds analog steer and clamps, so keys and joystick opposing cancel', () => {
    const left = { ...keys, steer: -1 };
    expect(mergeDriverIntent(left, { ...NO_TOUCH_HOLDS, steer: 0.6 }).steer).toBeCloseTo(-0.4, 12);
    expect(mergeDriverIntent(left, { ...NO_TOUCH_HOLDS, steer: -0.5 }).steer).toBe(-1);
    expect(mergeDriverIntent(keys, { ...NO_TOUCH_HOLDS, steer: 0.25 }).steer).toBeCloseTo(0.25, 12);
  });

  it('turns pedals on when either source holds them, and keeps them 0 or 1', () => {
    const merged = mergeDriverIntent({ ...keys, throttle: 1 }, { ...NO_TOUCH_HOLDS, brake: true, handbrake: true });
    expect(merged).toEqual({ steer: 0, throttle: 1, brake: 1, handbrake: 1 });
    const none = mergeDriverIntent(keys, { ...NO_TOUCH_HOLDS, throttle: true });
    expect(none.throttle).toBe(1);
    expect(none.brake).toBe(0);
  });
});

describe('ActionRepeatGuard (no accidental double activation)', () => {
  it('accepts the first activation and refuses a repeat inside the window', () => {
    const guard = new ActionRepeatGuard(250);
    expect(guard.accept('pause', 1000)).toBe(true);
    expect(guard.accept('pause', 1100)).toBe(false);
    expect(guard.accept('pause', 1249)).toBe(false);
    expect(guard.accept('pause', 1260)).toBe(true);
  });

  it('guards each action separately', () => {
    const guard = new ActionRepeatGuard(250);
    expect(guard.accept('pause', 0)).toBe(true);
    expect(guard.accept('reset', 10)).toBe(true);
  });
});
