import { describe, expect, it } from 'vitest';
import { MINIMAP_EDGE_MARGIN_PX, touchMinimapPlacement } from '../minimapView';
import { computeTouchLayout, rectsOverlap, type LayoutRect } from './touchLayout';

const BAR_PX = 22;

function minimapRect(width: number, height: number): LayoutRect {
  const { sizePx, origin } = touchMinimapPlacement(width, height);
  return { left: origin.x, top: origin.y, width: sizePx, height: sizePx + BAR_PX };
}

describe('minimap placement on a touch device keeps the thumb zones clear', () => {
  const sizes: [number, number][] = [
    [320, 568],
    [360, 640],
    [390, 844],
    [430, 932],
    [568, 320],
    [640, 360],
    [844, 390],
    [1024, 768],
  ];

  for (const [w, h] of sizes) {
    it(`does not cover the joystick or the pedals at ${w}x${h}`, () => {
      const map = minimapRect(w, h);
      const layout = computeTouchLayout({ width: w, height: h, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
      expect(rectsOverlap(map, layout.joystick)).toBe(false);
      expect(rectsOverlap(map, layout.throttle)).toBe(false);
      expect(rectsOverlap(map, layout.brake)).toBe(false);
      expect(rectsOverlap(map, layout.handbrake)).toBe(false);
    });

    it(`stays on screen at ${w}x${h}`, () => {
      const map = minimapRect(w, h);
      expect(map.left).toBeGreaterThanOrEqual(0);
      expect(map.top).toBeGreaterThanOrEqual(0);
      expect(map.left + map.width).toBeLessThanOrEqual(w);
      expect(map.top + map.height).toBeLessThanOrEqual(h);
    });
  }

  it('sits at the top right in portrait, above the pedals, and at the top in landscape', () => {
    const portrait = touchMinimapPlacement(390, 844).origin;
    expect(portrait.x + 160 + MINIMAP_EDGE_MARGIN_PX).toBeCloseTo(390, 6);
    expect(portrait.y).toBeLessThanOrEqual(360);
    const landscape = touchMinimapPlacement(844, 390);
    expect(landscape.origin.y).toBe(MINIMAP_EDGE_MARGIN_PX);
  });

  it('in landscape sits in the free gap between the joystick and the pedals', () => {
    for (const [w, h] of [[568, 320], [844, 390], [1024, 768]] as const) {
      const layout = computeTouchLayout({ width: w, height: h, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
      const { origin } = touchMinimapPlacement(w, h);
      expect(origin.x).toBeGreaterThanOrEqual(layout.joystick.left + layout.joystick.width - 1e-6);
      expect(origin.x + 160).toBeLessThanOrEqual(Math.min(layout.brake.left, layout.handbrake.left) + 1e-6);
    }
  });
});
