import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';
import type { InputController } from '../../input/inputController';
import { keyboardPointerKey, touchPointerKey, type HoldControl } from '../../input/touch/touchControlState';
import { useAppStore } from '../../state/appStore';
import { useCareerUiStore } from '../../state/careerUiStore';
import { useConfirmUiStore } from '../../state/confirmUiStore';
import { useGarageUiStore } from '../../state/garageUiStore';
import { computeTouchLayout, type LayoutRect, type SafeInsets, type TouchViewport } from './touchLayout';

/*
 * Touch driving controls: a joystick for steering (bottom left), and the pedals (bottom right): throttle, brake, and a
 * handbrake pill above the brake. They feed the input controller, which merges them with the keys. The vehicle formulas
 * are not touched here.
 *
 * Rendered only for a coarse primary pointer, so a desktop page has no extra DOM and no extra listeners. The controls
 * are live only while the game is running and no overlay (pause, garage, career, confirm) is open. Pointer capture keeps
 * a pedal held when the finger slides off it, and a release, cancel, or lost capture always releases it.
 */

const COARSE_QUERY = '(pointer: coarse)';

function readSafeInsets(): SafeInsets {
  // A hidden probe reads env(safe-area-inset-*) as the browser resolves it. Without viewport-fit=cover it reads zero.
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;' +
    'padding-top:env(safe-area-inset-top,0px);padding-right:env(safe-area-inset-right,0px);' +
    'padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);';
  document.body.appendChild(probe);
  const style = window.getComputedStyle(probe);
  const read = (value: string): number => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  };
  const insets = {
    top: read(style.paddingTop),
    right: read(style.paddingRight),
    bottom: read(style.paddingBottom),
    left: read(style.paddingLeft),
  };
  probe.remove();
  return insets;
}

function readTouchViewport(): TouchViewport {
  const visual = window.visualViewport;
  return {
    width: Math.round(visual?.width ?? window.innerWidth),
    height: Math.round(visual?.height ?? window.innerHeight),
    insets: readSafeInsets(),
  };
}

/** Viewport size and safe areas. Recomputed on resize, orientation change, and visual-viewport change (toolbars). */
function useTouchViewport(): TouchViewport {
  const [viewport, setViewport] = useState<TouchViewport>(readTouchViewport);
  useEffect(() => {
    const update = () => setViewport(readTouchViewport());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, []);
  return viewport;
}

/** True when the primary pointer is coarse (a finger). Follows changes of the media query. */
function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(() => window.matchMedia(COARSE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(COARSE_QUERY);
    const update = () => setCoarse(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return coarse;
}

function rectStyle(rect: LayoutRect): { left: number; top: number; width: number; height: number } {
  return { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
}

export interface TouchControlsProps {
  input: InputController;
}

export function TouchControls({ input }: TouchControlsProps) {
  const coarse = useCoarsePointer();
  const viewport = useTouchViewport();
  const layout = useMemo(() => computeTouchLayout(viewport), [viewport]);

  const status = useAppStore((state) => state.status);
  const paused = useAppStore((state) => state.paused);
  const garageOpen = useGarageUiStore((state) => state.open);
  const careerOpen = useCareerUiStore((state) => state.open);
  const confirmOpen = useConfirmUiStore((state) => state.request !== null);
  const ready = status === 'running';
  const blocked = paused || garageOpen || careerOpen || confirmOpen;
  const live = coarse && ready && !blocked;

  // Gameplay input gating: the holds are enabled only when the game runs and no overlay is open. Turning them off
  // releases everything.
  useEffect(() => {
    input.touch.setEnabled(live);
  }, [input, live]);

  // A layout change (rotation, toolbar, safe area) cancels every touch, so a control cannot stay held through it.
  useEffect(() => {
    input.touch.releaseAll();
  }, [input, viewport]);

  // Leaving the game releases everything.
  useEffect(() => () => input.touch.setEnabled(false), [input]);

  // Re-render when the holds or the enabled state change, from either the UI or the outside (blur, pause, overlays).
  useSyncExternalStore(input.touch.subscribe, input.touch.getVersion);

  const knobRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);

  if (!coarse) return null;

  const holding = (control: HoldControl): boolean => input.touch.holding(control);
  const pedalProps = (control: 'throttle' | 'brake' | 'handbrake') => ({
    pressed: holding(control),
    enabled: live,
  });

  const moveKnob = (x: number, y: number) => {
    if (knobRef.current) knobRef.current.style.transform = `translate(calc(-50% + ${x.toFixed(1)}px), calc(-50% + ${y.toFixed(1)}px))`;
  };
  const resetKnob = () => moveKnob(0, 0);

  const joystickDown = (event: PointerEvent<HTMLDivElement>) => {
    const base = baseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    const radius = rect.width / 2;
    const accepted = input.touch.press(touchPointerKey(event.pointerId), 'steer', {
      centreX: rect.left + radius,
      centreY: rect.top + radius,
      radiusPx: radius,
    });
    if (!accepted) return;
    event.preventDefault();
    try {
      base.setPointerCapture(event.pointerId);
    } catch {
      // The pointer ended before capture. The release handlers still run for it.
    }
    const sample = input.touch.move(touchPointerKey(event.pointerId), event.clientX, event.clientY);
    if (sample) moveKnob(sample.knobX, sample.knobY);
  };
  const joystickMove = (event: PointerEvent<HTMLDivElement>) => {
    const sample = input.touch.move(touchPointerKey(event.pointerId), event.clientX, event.clientY);
    if (sample) moveKnob(sample.knobX, sample.knobY);
  };
  const joystickUp = (event: PointerEvent<HTMLDivElement>) => {
    if (input.touch.release(touchPointerKey(event.pointerId)) === 'steer') resetKnob();
  };

  const holdDown = (control: HoldControl) => (event: PointerEvent<HTMLButtonElement>) => {
    if (!input.touch.press(touchPointerKey(event.pointerId), control)) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // As above: the release handlers still run.
    }
  };
  const holdUp = (event: PointerEvent<HTMLButtonElement>) => {
    input.touch.release(touchPointerKey(event.pointerId));
  };

  // Keyboard operation of a pedal: Space or Enter holds it, and releasing the key releases it. The same ownership table
  // is used, so a key and a finger cannot both hold the same pedal.
  const keyDown = (control: HoldControl) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if ((event.code !== 'Space' && event.code !== 'Enter') || event.repeat) return;
    if (input.touch.press(keyboardPointerKey(event.code), control)) event.preventDefault();
  };
  const keyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    input.touch.release(keyboardPointerKey(event.code));
  };
  const keyBlur = () => {
    input.touch.release(keyboardPointerKey('Space'));
    input.touch.release(keyboardPointerKey('Enter'));
  };

  const steerHeld = holding('steer');
  const stateWord = !ready ? 'Loading' : blocked ? 'Paused or menu open' : 'Ready';

  return (
    <div
      className={`touch-layer${live ? '' : ' touch-layer-off'}`}
      role="group"
      aria-label={`Driving controls. ${stateWord}.`}
      data-enabled={live ? 'true' : 'false'}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        ref={baseRef}
        className={`touch-joystick${steerHeld ? ' is-held' : ''}`}
        style={rectStyle(layout.joystick)}
        aria-hidden="true"
        onPointerDown={joystickDown}
        onPointerMove={joystickMove}
        onPointerUp={joystickUp}
        onPointerCancel={joystickUp}
        onLostPointerCapture={joystickUp}
      >
        <span className="touch-joystick-guide touch-joystick-guide-left" aria-hidden="true">
          ‹
        </span>
        <span className="touch-joystick-guide touch-joystick-guide-right" aria-hidden="true">
          ›
        </span>
        <div ref={knobRef} className="touch-joystick-knob" />
      </div>

      <button
        type="button"
        className={`touch-control touch-handbrake${pedalProps('handbrake').pressed ? ' is-pressed' : ''}`}
        style={rectStyle(layout.handbrake)}
        aria-label="Handbrake. Hold. Keyboard: Space"
        aria-pressed={pedalProps('handbrake').pressed}
        aria-disabled={!live}
        data-enabled={live ? 'true' : 'false'}
        onPointerDown={holdDown('handbrake')}
        onPointerUp={holdUp}
        onPointerCancel={holdUp}
        onLostPointerCapture={holdUp}
        onKeyDown={keyDown('handbrake')}
        onKeyUp={keyUp}
        onBlur={keyBlur}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span className="touch-label">Hand</span>
      </button>

      <button
        type="button"
        className={`touch-control touch-brake${pedalProps('brake').pressed ? ' is-pressed' : ''}`}
        style={rectStyle(layout.brake)}
        aria-label="Brake. Hold. Keyboard: S or Down"
        aria-pressed={pedalProps('brake').pressed}
        aria-disabled={!live}
        data-enabled={live ? 'true' : 'false'}
        onPointerDown={holdDown('brake')}
        onPointerUp={holdUp}
        onPointerCancel={holdUp}
        onLostPointerCapture={holdUp}
        onKeyDown={keyDown('brake')}
        onKeyUp={keyUp}
        onBlur={keyBlur}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span className="touch-label">Brake</span>
      </button>

      <button
        type="button"
        className={`touch-control touch-throttle${pedalProps('throttle').pressed ? ' is-pressed' : ''}`}
        style={rectStyle(layout.throttle)}
        aria-label="Throttle. Hold to accelerate. Keyboard: W or Up"
        aria-pressed={pedalProps('throttle').pressed}
        aria-disabled={!live}
        data-enabled={live ? 'true' : 'false'}
        onPointerDown={holdDown('throttle')}
        onPointerUp={holdUp}
        onPointerCancel={holdUp}
        onLostPointerCapture={holdUp}
        onKeyDown={keyDown('throttle')}
        onKeyUp={keyUp}
        onBlur={keyBlur}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span className="touch-label">Gas</span>
      </button>
    </div>
  );
}
