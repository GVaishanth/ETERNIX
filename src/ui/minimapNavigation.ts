import type { NavigationRoute } from '../navigation/navigationPath';

/*
 * Navigation marks for the minimap (plain mutable values, read in the minimap's own draw loop, like the race marks).
 * The route is written when it changes, not per frame. Simulation coordinates: x east, z north.
 */

let route: NavigationRoute | null = null;
let garage: { x: number; z: number } | null = null;

export function setMinimapRoute(next: NavigationRoute | null): void {
  route = next;
}

export function setMinimapGarage(point: { x: number; z: number } | null): void {
  garage = point;
}

export interface MinimapNavigation {
  readonly route: NavigationRoute | null;
  readonly garage: { x: number; z: number } | null;
}

const view: { route: NavigationRoute | null; garage: { x: number; z: number } | null } = { route, garage };

/** Read-only view for the minimap. */
export function getMinimapNavigation(): MinimapNavigation {
  view.route = route;
  view.garage = garage;
  return view;
}

/**
 * A route segment is drawn only when both ends are on the minimap's view and close together. On a loop, a segment
 * that spans the far side of the view would cross the whole map, so it is skipped.
 */
export function routeSegmentDrawable(ax: number, ay: number, bx: number, by: number, sizePx: number): boolean {
  return Math.hypot(bx - ax, by - ay) <= sizePx / 2;
}

/** A route point in simulation coordinates. */
export interface RoutePoint {
  readonly x: number;
  readonly z: number;
}

/** The shortest signed difference for a coordinate step on a loop of `period` metres: in (-period/2, period/2]. */
function shortestStep(delta: number, period: number): number {
  const wrapped = (((delta % period) + period) % period);
  return wrapped > period / 2 ? wrapped - period : wrapped;
}

/**
 * The route with every step taken the short way round a loop, so the path is continuous across the seam of the loop.
 * On a loop the route's points can be wrapped into one period, and a raw step across the seam jumps by a period. The
 * unwrapped path has no such jump: it may run past the period edge, and the full map draws copies of it to cover that.
 * Null period (a finite world): the points are returned unchanged.
 */
export function unwrapRoute(points: readonly RoutePoint[], period: number | null): RoutePoint[] {
  const out: RoutePoint[] = [];
  let x = 0;
  let z = 0;
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    if (!point) continue;
    if (i === 0 || out.length === 0) {
      x = point.x;
      z = point.z;
    } else {
      const previous = points[i - 1];
      if (!previous) continue;
      const dx = point.x - previous.x;
      const dz = point.z - previous.z;
      x += period === null ? dx : shortestStep(dx, period);
      z += period === null ? dz : shortestStep(dz, period);
    }
    out.push({ x, z });
  }
  return out;
}
