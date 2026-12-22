import { describe, expect, it } from 'vitest';
import { TOUCH_CONFIG } from '../../config/touchConfig';
import { computeTouchLayout, rectsOverlap, rectsWithin, type SafeInsets, type TouchViewport } from './touchLayout';

const NONE: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
/** Notch at the top (iPhone portrait) and a bottom home bar. */
const NOTCH_PORTRAIT: SafeInsets = { top: 47, right: 0, bottom: 34, left: 0 };
/** Notch at the side (landscape with a notch on the left). */
const NOTCH_LANDSCAPE: SafeInsets = { top: 0, right: 0, bottom: 21, left: 47 };
/** Rounded corners on both sides (landscape). */
const CORNERS_LANDSCAPE: SafeInsets = { top: 0, right: 34, bottom: 21, left: 34 };

const PORTRAIT_SIZES: [number, number][] = [
  [320, 568], // small phone
  [360, 640],
  [360, 780], // tall Android
  [390, 844],
  [412, 915],
  [430, 932], // large phone
  [673, 841], // foldable, unfolded portrait
  [768, 1024], // tablet portrait
  [834, 1194], // tablet, large
];
const LANDSCAPE_SIZES: [number, number][] = [
  [568, 320],
  [640, 360], // short phone
  [667, 375],
  [740, 360],
  [844, 390], // standard phone
  [932, 430], // large phone
  [915, 412],
  [1024, 768], // tablet landscape
  [1194, 834],
];

function viewport(width: number, height: number, insets: SafeInsets = NONE): TouchViewport {
  return { width, height, insets };
}

describe('touch layout: every supported size and safe area', () => {
  const cases: { label: string; vp: TouchViewport }[] = [];
  for (const [w, h] of PORTRAIT_SIZES) {
    cases.push({ label: `portrait ${w}x${h}`, vp: viewport(w, h) });
    cases.push({ label: `portrait ${w}x${h} notch`, vp: viewport(w, h, NOTCH_PORTRAIT) });
  }
  for (const [w, h] of LANDSCAPE_SIZES) {
    cases.push({ label: `landscape ${w}x${h}`, vp: viewport(w, h) });
    cases.push({ label: `landscape ${w}x${h} side notch`, vp: viewport(w, h, NOTCH_LANDSCAPE) });
    cases.push({ label: `landscape ${w}x${h} corners`, vp: viewport(w, h, CORNERS_LANDSCAPE) });
  }

  for (const { label, vp } of cases) {
    it(`fits, stays inside the safe area, and does not overlap: ${label}`, () => {
      const layout = computeTouchLayout(vp);
      expect(layout.fits).toBe(true);
      const bounds = {
        left: vp.insets.left,
        top: vp.insets.top,
        width: vp.width - vp.insets.left - vp.insets.right,
        height: vp.height - vp.insets.top - vp.insets.bottom,
      };
      const rects = [layout.joystick, layout.throttle, layout.brake, layout.handbrake];
      expect(rectsWithin(bounds, rects)).toBe(true);
      for (let a = 0; a < rects.length; a += 1) {
        for (let b = a + 1; b < rects.length; b += 1) {
          expect(rectsOverlap(rects[a]!, rects[b]!)).toBe(false);
        }
      }
    });

    it(`keeps every target at least the minimum size: ${label}`, () => {
      const layout = computeTouchLayout(vp);
      expect(layout.joystick.width).toBeGreaterThanOrEqual(TOUCH_CONFIG.minTargetPx);
      expect(layout.throttle.width).toBeGreaterThanOrEqual(TOUCH_CONFIG.minTargetPx);
      expect(layout.brake.width).toBeGreaterThanOrEqual(TOUCH_CONFIG.minTargetPx);
      expect(layout.handbrake.height).toBeGreaterThanOrEqual(TOUCH_CONFIG.minTargetPx * 0.75);
    });

    it(`keeps the thumb controls in the lower part of the screen, out of the view centre: ${label}`, () => {
      const layout = computeTouchLayout(vp);
      // Portrait keeps the thumb controls in the lower half. The shortest landscape phones (320 px tall) allow them up
      // to 58% of the height, because the joystick and pedals must still be full size there.
      const lowerLimit = layout.orientation === 'portrait' ? vp.height * 0.5 : vp.height * 0.42;
      expect(layout.joystick.top).toBeGreaterThanOrEqual(lowerLimit);
      expect(layout.throttle.top).toBeGreaterThanOrEqual(lowerLimit);
      expect(layout.handbrake.top).toBeGreaterThanOrEqual(lowerLimit);
    });
  }
});

describe('touch layout: placement and responsiveness', () => {
  it('puts the joystick bottom-left and the pedals bottom-right, in portrait and in landscape', () => {
    for (const [w, h] of [[390, 844], [844, 390]] as const) {
      const layout = computeTouchLayout(viewport(w, h));
      expect(layout.joystick.left).toBeLessThan(w / 2);
      expect(layout.throttle.left + layout.throttle.width).toBeGreaterThan(w / 2);
      expect(layout.throttle.top + layout.throttle.height).toBeCloseTo(h - TOUCH_CONFIG.edgeMarginPx, 6);
      expect(layout.joystick.top + layout.joystick.height).toBeCloseTo(h - TOUCH_CONFIG.edgeMarginPx, 6);
    }
  });

  it('reports the orientation from the viewport shape', () => {
    expect(computeTouchLayout(viewport(390, 844)).orientation).toBe('portrait');
    expect(computeTouchLayout(viewport(844, 390)).orientation).toBe('landscape');
    expect(computeTouchLayout(viewport(500, 500)).orientation).toBe('landscape');
  });

  it('rotating a phone changes the layout (orientation change recalculates)', () => {
    const portrait = computeTouchLayout(viewport(390, 844));
    const landscape = computeTouchLayout(viewport(844, 390));
    expect(landscape.throttle.left).not.toBe(portrait.throttle.left);
    expect(landscape.joystick.top).not.toBe(portrait.joystick.top);
  });

  it('a larger screen gets larger thumb targets, capped at the configured maximum', () => {
    const small = computeTouchLayout(viewport(360, 640));
    const big = computeTouchLayout(viewport(430, 932));
    const tablet = computeTouchLayout(viewport(834, 1194));
    expect(big.throttle.width).toBeGreaterThan(small.throttle.width);
    expect(tablet.throttle.width).toBeLessThanOrEqual(TOUCH_CONFIG.throttleMaxPx + 1e-9);
    expect(tablet.joystick.width).toBeLessThanOrEqual(TOUCH_CONFIG.joystickMaxPx + 1e-9);
  });

  it('shrinks everything together when the screen is narrow, and keeps the pedal column proportional', () => {
    const narrow = computeTouchLayout(viewport(320, 568));
    expect(narrow.scale).toBeLessThan(1);
    expect(narrow.brake.width / narrow.throttle.width).toBeCloseTo(0.8, 6);
  });

  it('keeps a notch from covering a control: controls move up or in by the inset', () => {
    const plain = computeTouchLayout(viewport(390, 844));
    const notch = computeTouchLayout(viewport(390, 844, NOTCH_PORTRAIT));
    expect(notch.throttle.top + notch.throttle.height).toBeLessThanOrEqual(plain.throttle.top + plain.throttle.height);
    expect(notch.throttle.top + notch.throttle.height).toBeLessThanOrEqual(844 - NOTCH_PORTRAIT.bottom);
    const side = computeTouchLayout(viewport(844, 390, NOTCH_LANDSCAPE));
    expect(side.joystick.left).toBeGreaterThanOrEqual(NOTCH_LANDSCAPE.left);
  });

  it('reports fits: false when the screen is too small for the minimum targets (and never claims overlap is fine)', () => {
    const tiny = computeTouchLayout(viewport(200, 200));
    expect(tiny.fits).toBe(false);
  });

  it('is pure: the same viewport gives the same layout', () => {
    expect(computeTouchLayout(viewport(412, 915, NOTCH_PORTRAIT))).toEqual(computeTouchLayout(viewport(412, 915, NOTCH_PORTRAIT)));
  });
});
