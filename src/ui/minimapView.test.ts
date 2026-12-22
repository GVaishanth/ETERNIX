import { describe, expect, it } from 'vitest';
import {
  clampMinimapOrigin,
  clampMinimapSize,
  defaultMinimapOrigin,
  MINIMAP_DEFAULT_SIZE_PX,
  MINIMAP_EDGE_MARGIN_PX,
  MINIMAP_MAX_SIZE_PX,
  MINIMAP_MIN_SIZE_PX,
  resizedSize,
} from './minimapView';

describe('minimap panel size', () => {
  it('keeps the default at the old fixed size, so the look is unchanged until the player resizes it', () => {
    expect(MINIMAP_DEFAULT_SIZE_PX).toBe(220);
    expect(clampMinimapSize(MINIMAP_DEFAULT_SIZE_PX)).toBe(220);
  });

  it('clamps to the minimum and maximum', () => {
    expect(clampMinimapSize(10)).toBe(MINIMAP_MIN_SIZE_PX);
    expect(clampMinimapSize(10_000)).toBe(MINIMAP_MAX_SIZE_PX);
    expect(clampMinimapSize(Number.NaN)).toBe(MINIMAP_DEFAULT_SIZE_PX);
  });

  it('grows when the resize handle is dragged right and down, and shrinks when dragged back', () => {
    expect(resizedSize(220, 40, 40)).toBe(260);
    expect(resizedSize(220, -30, -30)).toBe(190);
    expect(resizedSize(220, 1000, 1000)).toBe(MINIMAP_MAX_SIZE_PX);
    expect(resizedSize(220, -1000, -1000)).toBe(MINIMAP_MIN_SIZE_PX);
  });

  it('a diagonal drag uses the average of the two components', () => {
    expect(resizedSize(220, 60, 0)).toBe(250);
    expect(resizedSize(220, 0, 60)).toBe(250);
  });
});

describe('minimap panel position', () => {
  it('starts in the bottom-right corner, inset by the margin', () => {
    expect(defaultMinimapOrigin(220, 1280, 720)).toEqual({ x: 1280 - 220 - MINIMAP_EDGE_MARGIN_PX, y: 720 - 220 - MINIMAP_EDGE_MARGIN_PX });
  });

  it('keeps the whole panel on screen when it is dragged past an edge', () => {
    expect(clampMinimapOrigin({ x: -50, y: -50 }, 220, 1280, 720)).toEqual({ x: 0, y: 0 });
    expect(clampMinimapOrigin({ x: 5000, y: 5000 }, 220, 1280, 720)).toEqual({ x: 1280 - 220, y: 720 - 220 });
  });

  it('leaves a position that is already on screen alone', () => {
    expect(clampMinimapOrigin({ x: 300, y: 200 }, 220, 1280, 720)).toEqual({ x: 300, y: 200 });
  });

  it('never goes negative when the window is smaller than the panel', () => {
    expect(clampMinimapOrigin({ x: 10, y: 10 }, 220, 100, 100)).toEqual({ x: 0, y: 0 });
  });
});
