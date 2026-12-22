import { computeTouchLayout } from './touch/touchLayout';
/*
 * Minimap panel geometry: size and position on screen. Pure functions, no DOM. The map's scale is fixed
 * (minimapModel.ts), so a bigger panel shows more of the city; it does not zoom the streets.
 */

/** Smallest and largest panel side, in CSS pixels. The default is the old fixed size. */
export const MINIMAP_DEFAULT_SIZE_PX = 220;
export const MINIMAP_MIN_SIZE_PX = 160;
export const MINIMAP_MAX_SIZE_PX = 560;
/** Size change for each press of the + and − buttons. */
export const MINIMAP_SIZE_STEP_PX = 60;
/** Gap between the panel and the window edge in the default position. */
export const MINIMAP_EDGE_MARGIN_PX = 18;

export interface MinimapOrigin {
  /** Top-left corner of the panel, in CSS pixels from the window's top-left. */
  x: number;
  y: number;
}

export function clampMinimapSize(sizePx: number): number {
  if (!Number.isFinite(sizePx)) return MINIMAP_DEFAULT_SIZE_PX;
  return Math.min(MINIMAP_MAX_SIZE_PX, Math.max(MINIMAP_MIN_SIZE_PX, Math.round(sizePx)));
}

/**
 * Size after a drag of the resize handle. The handle sits at the bottom-right corner, so moving it right or down grows
 * the panel. The average of the two components keeps a diagonal drag steady.
 */
export function resizedSize(startSizePx: number, dragDxPx: number, dragDyPx: number): number {
  return clampMinimapSize(startSizePx + (dragDxPx + dragDyPx) / 2);
}

/** Keeps the whole panel inside the window, so it can always be grabbed again. */
export function clampMinimapOrigin(origin: MinimapOrigin, sizePx: number, viewportWidthPx: number, viewportHeightPx: number): MinimapOrigin {
  const maxX = Math.max(0, viewportWidthPx - sizePx);
  const maxY = Math.max(0, viewportHeightPx - sizePx);
  return {
    x: Math.min(maxX, Math.max(0, origin.x)),
    y: Math.min(maxY, Math.max(0, origin.y)),
  };
}

/** The default position: the bottom-right corner, inset by the margin. */
/**
 * Default placement on a touch device. The map is placed from the touch layout, so it never covers the joystick or the
 * pedals. Portrait: the top right, above the pedal column (and no lower than MINIMAP_TOUCH_TOP_PX). Landscape: the top,
 * centred in the free gap between the joystick and the pedals. The user can still drag it.
 */
export const MINIMAP_TOUCH_SIZE_PX = 160;
export const MINIMAP_TOUCH_TOP_PX = 360;
/** Height of the map's title bar, counted in the reserved space. */
const MAP_BAR_PX = 22;
/** Space kept between the map and the pedal column above it. */
const MAP_PEDAL_GAP_PX = 12;

export function touchMinimapPlacement(viewportWidthPx: number, viewportHeightPx: number): { sizePx: number; origin: MinimapOrigin } {
  const sizePx = clampMinimapSize(MINIMAP_TOUCH_SIZE_PX);
  const layout = computeTouchLayout({
    width: viewportWidthPx,
    height: viewportHeightPx,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  });
  let x: number;
  let y: number;
  if (layout.orientation === 'landscape') {
    const freeLeft = layout.joystick.left + layout.joystick.width;
    const freeRight = Math.min(layout.brake.left, layout.handbrake.left);
    x = (freeLeft + freeRight) / 2 - sizePx / 2;
    y = MINIMAP_EDGE_MARGIN_PX;
  } else {
    x = viewportWidthPx - sizePx - MINIMAP_EDGE_MARGIN_PX;
    const pedalTop = Math.min(layout.handbrake.top, layout.brake.top, layout.throttle.top);
    y = Math.min(MINIMAP_TOUCH_TOP_PX, pedalTop - MAP_PEDAL_GAP_PX - (sizePx + MAP_BAR_PX));
  }
  return { sizePx, origin: clampMinimapOrigin({ x, y }, sizePx, viewportWidthPx, viewportHeightPx) };
}

export function defaultMinimapOrigin(sizePx: number, viewportWidthPx: number, viewportHeightPx: number): MinimapOrigin {
  return clampMinimapOrigin(
    { x: viewportWidthPx - sizePx - MINIMAP_EDGE_MARGIN_PX, y: viewportHeightPx - sizePx - MINIMAP_EDGE_MARGIN_PX },
    sizePx,
    viewportWidthPx,
    viewportHeightPx,
  );
}
