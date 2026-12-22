import { TOUCH_CONFIG } from '../../config/touchConfig';

/*
 * Pure placement of the touch driving controls. The joystick sits bottom-left under the left thumb, and the pedals sit
 * bottom-right under the right thumb, in both orientations. Everything is placed from the visible viewport and the
 * safe-area insets, so a notch, a rounded corner, or a browser toolbar that changes the visible size moves the controls
 * inside the usable area.
 *
 * Sizes come from the shorter side, so a phone in landscape gets the same thumb targets as in portrait. If the joystick
 * and pedals do not fit side by side, all sizes scale down together. If they cannot fit down to the minimum target size,
 * the layout reports fits: false and the caller keeps the controls at that minimum.
 */

export interface SafeInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface TouchViewport {
  /** Visible viewport size, CSS px. */
  readonly width: number;
  readonly height: number;
  readonly insets: SafeInsets;
}

export interface LayoutRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type TouchOrientation = 'portrait' | 'landscape';

export interface TouchLayout {
  readonly orientation: TouchOrientation;
  /** Joystick base: a circle of diameter `width`. */
  readonly joystick: LayoutRect;
  /** Throttle: a circle. */
  readonly throttle: LayoutRect;
  /** Brake: a rounded square. */
  readonly brake: LayoutRect;
  /** Handbrake: a pill above the brake. */
  readonly handbrake: LayoutRect;
  /** Scale applied to the nominal sizes, 1 when everything fits at full size. */
  readonly scale: number;
  /** False when even the scaled sizes cannot fit the viewport without overlap. */
  readonly fits: boolean;
}

export const NOMINAL = {
  joystickPerShort: 0.42,
  throttlePerShort: 0.32,
  /** Brake is a rounded square this fraction of the throttle's diameter. */
  brakeRatio: 0.8,
  /** The handbrake is a pill as wide as the brake and this fraction of the brake's width tall. */
  handbrakeHeightRatio: 0.6,
} as const;

/** The handbrake pill may be shorter than the other targets. Its smallest height is this fraction of minTargetPx. */
const HANDBRAKE_MIN_HEIGHT_FRACTION = 0.75;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Layout for a viewport. Pure: the same input always gives the same rectangles. */
export function computeTouchLayout(viewport: TouchViewport): TouchLayout {
  const { width, height, insets } = viewport;
  const orientation: TouchOrientation = width >= height ? 'landscape' : 'portrait';
  const short = Math.max(0, Math.min(width, height));
  const margin = TOUCH_CONFIG.edgeMarginPx;
  const gap = TOUCH_CONFIG.gapPx;

  // Nominal sizes from the shorter side, clamped to the configured bounds.
  const joystickNominal = clamp(short * NOMINAL.joystickPerShort, TOUCH_CONFIG.joystickMinPx, TOUCH_CONFIG.joystickMaxPx);
  const throttleNominal = clamp(short * NOMINAL.throttlePerShort, TOUCH_CONFIG.throttleMinPx, TOUCH_CONFIG.throttleMaxPx);
  const brakeNominal = throttleNominal * NOMINAL.brakeRatio;
  const handbrakeHeightNominal = brakeNominal * NOMINAL.handbrakeHeightRatio;

  // Horizontal: joystick, gap, then the pedal cluster (brake, gap, throttle), all inside the side margins.
  const availableWidth = Math.max(0, width - insets.left - insets.right - 2 * margin);
  const neededWidth = joystickNominal + gap + brakeNominal + gap + throttleNominal;
  const widthScale = neededWidth > 0 ? availableWidth / neededWidth : 1;

  // Vertical: the pedal column (handbrake, gap, brake) and the joystick and throttle, above the bottom margin.
  const availableHeight = Math.max(0, height - insets.top - insets.bottom - 2 * margin);
  const neededHeight = Math.max(joystickNominal, throttleNominal, handbrakeHeightNominal + gap + brakeNominal);
  const heightScale = neededHeight > 0 ? availableHeight / neededHeight : 1;

  const scale = Math.min(1, widthScale, heightScale);
  const joystickSize = joystickNominal * scale;
  const throttleSize = throttleNominal * scale;
  const brakeSize = brakeNominal * scale;
  const handbrakeHeight = handbrakeHeightNominal * scale;
  const gapScaled = gap * scale;

  const bottomEdge = height - insets.bottom - margin;
  const leftEdge = insets.left + margin;
  const rightEdge = width - insets.right - margin;

  const joystick: LayoutRect = { left: leftEdge, top: bottomEdge - joystickSize, width: joystickSize, height: joystickSize };
  const throttle: LayoutRect = { left: rightEdge - throttleSize, top: bottomEdge - throttleSize, width: throttleSize, height: throttleSize };
  const brake: LayoutRect = { left: throttle.left - gapScaled - brakeSize, top: bottomEdge - brakeSize, width: brakeSize, height: brakeSize };
  // The handbrake pill sits above the brake, the same width, so the pedal column reads as one unit.
  const handbrake: LayoutRect = { left: brake.left, top: brake.top - gapScaled - handbrakeHeight, width: brakeSize, height: handbrakeHeight };

  const bounds: LayoutRect = {
    left: insets.left,
    top: insets.top,
    width: width - insets.left - insets.right,
    height: height - insets.top - insets.bottom,
  };
  const rects = [joystick, throttle, brake, handbrake];
  const targetsBig = joystick.width >= TOUCH_CONFIG.minTargetPx && throttle.width >= TOUCH_CONFIG.minTargetPx && brake.width >= TOUCH_CONFIG.minTargetPx;
  const handbrakeBig = handbrake.height >= TOUCH_CONFIG.minTargetPx * HANDBRAKE_MIN_HEIGHT_FRACTION;
  let overlap = false;
  for (let a = 0; a < rects.length && !overlap; a += 1) {
    for (let b = a + 1; b < rects.length && !overlap; b += 1) {
      const ra = rects[a];
      const rb = rects[b];
      if (ra && rb && rectsOverlap(ra, rb)) overlap = true;
    }
  }
  const fits = targetsBig && handbrakeBig && !overlap && rectsWithin(bounds, rects);

  return { orientation, joystick, throttle, brake, handbrake, scale, fits };
}

/** True when every rectangle lies inside the bounds. */
export function rectsWithin(bounds: LayoutRect, rects: readonly LayoutRect[]): boolean {
  const eps = 1e-6;
  return rects.every(
    (r) =>
      r.left >= bounds.left - eps &&
      r.top >= bounds.top - eps &&
      r.left + r.width <= bounds.left + bounds.width + eps &&
      r.top + r.height <= bounds.top + bounds.height + eps,
  );
}

/** True when two rectangles share any area. Touching edges do not count. */
export function rectsOverlap(a: LayoutRect, b: LayoutRect): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}
