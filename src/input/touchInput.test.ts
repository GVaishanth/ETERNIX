import { describe, expect, it } from 'vitest';
import { InputController } from './inputController';
import { keysToInput } from './keyBindings';
import { touchPointerKey } from './touch/touchControlState';

/*
 * The touch layer as the input controller sees it. Node has no DOM, so the window and document are EventTargets, the same
 * way inputController.test.ts runs. These tests cover the loading gate, desktop parity, and cleanup.
 */

class FakeKeyEvent extends Event {
  readonly code: string;
  readonly repeat = false;
  readonly shiftKey = false;
  constructor(type: 'keydown' | 'keyup', code: string) {
    super(type, { cancelable: true });
    this.code = code;
  }
}

class FakeDocument extends EventTarget {
  hidden = false;
}

const BASE = { centreX: 100, centreY: 500, radiusPx: 80 };
const A = touchPointerKey(1);

function attached() {
  const view = new EventTarget();
  const doc = new FakeDocument();
  const controller = new InputController();
  const detach = controller.attach(view, doc);
  const press = (code: string) => view.dispatchEvent(new FakeKeyEvent('keydown', code));
  const release = (code: string) => view.dispatchEvent(new FakeKeyEvent('keyup', code));
  return { view, doc, controller, detach, press, release };
}

describe('desktop input is unchanged', () => {
  it('samples exactly the keyboard intent when no touch is involved', () => {
    const { controller, press, release, detach } = attached();
    press('KeyW');
    press('KeyA');
    expect(controller.sample()).toEqual(keysToInput(new Set(['KeyW', 'KeyA'])));
    release('KeyA');
    expect(controller.sample()).toEqual({ steer: 0, throttle: 1, brake: 0, handbrake: 0 });
    expect(controller.pressedKeys).toEqual(['KeyW']);
    detach();
  });

  it('keeps the keyboard steering binary (A is exactly -1)', () => {
    const { controller, press, detach } = attached();
    press('KeyA');
    expect(controller.sample().steer).toBe(-1);
    detach();
  });

  it('reports no touch labels in pressedKeys when nothing is touched', () => {
    const { controller, detach } = attached();
    expect(controller.pressedKeys).toEqual([]);
    detach();
  });
});

describe('touch holds through the input controller', () => {
  it('ignores touch while the controls are disabled (loading, pause, overlays)', () => {
    const { controller, detach } = attached();
    expect(controller.touch.press(A, 'throttle')).toBe(false);
    expect(controller.sample()).toEqual({ steer: 0, throttle: 0, brake: 0, handbrake: 0 });
    detach();
  });

  it('merges an enabled touch hold with the keys', () => {
    const { controller, press, detach } = attached();
    controller.touch.setEnabled(true);
    controller.touch.press(A, 'steer', BASE);
    controller.touch.move(A, BASE.centreX + 40, BASE.centreY);
    controller.touch.press(touchPointerKey(2), 'throttle');
    press('KeyS');
    const intent = controller.sample();
    expect(intent.throttle).toBe(1);
    expect(intent.brake).toBe(1);
    expect(intent.steer).toBeCloseTo(0.43, 1);
    expect(controller.pressedKeys).toContain('touch:throttle');
    detach();
  });

  it('releases every touch hold on window blur (focus loss)', () => {
    const { controller, view, detach } = attached();
    controller.touch.setEnabled(true);
    controller.touch.press(A, 'throttle');
    view.dispatchEvent(new Event('blur'));
    expect(controller.touch.holds().throttle).toBe(false);
    expect(controller.sample().throttle).toBe(0);
    detach();
  });

  it('releases every touch hold when the tab is hidden, and reports the visibility as before', () => {
    const view = new EventTarget();
    const doc = new FakeDocument();
    const controller = new InputController();
    const seen: boolean[] = [];
    const detach = controller.attach(view, doc, { onVisibilityChange: (hidden) => seen.push(hidden) });
    controller.touch.setEnabled(true);
    controller.touch.press(A, 'handbrake');
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(controller.touch.holds().handbrake).toBe(false);
    expect(seen).toEqual([true]);
    detach();
  });

  it('leaving the game (detach) releases touch and keys, so nothing stays held', () => {
    const { controller, press, detach } = attached();
    controller.touch.setEnabled(true);
    controller.touch.press(A, 'brake');
    press('KeyW');
    detach();
    expect(controller.touch.holds()).toEqual({ steer: 0, throttle: false, brake: false, handbrake: false });
    expect(controller.sample()).toEqual({ steer: 0, throttle: 0, brake: 0, handbrake: 0 });
    expect(controller.touch.isEnabled).toBe(true);
  });
});
