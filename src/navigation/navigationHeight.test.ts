/*
 * The navigation ribbon follows the road's height. A route on an overpass or the mountain road above the tunnel is drawn
 * on that road, not at ground level under it (where it looked like it ran through the tunnel wall). The route itself is
 * unchanged: only the height of each point is new, and the ribbon reads it.
 */
import { describe, expect, it } from 'vitest';
import { getWorldDefinition } from '../world/worlds';
import { laneSample } from '../traffic/laneGraph';
import { tunnelSpan } from '../world/city/tunnelBore';
import { buildNavigationRoute, type NavigationGoal } from './navigationPath';
import { ribbonPositions } from '../render/navigationVisuals';

const ROUTE_Y = 0.1;

describe('navigation ribbon height', () => {
  const world = getWorldDefinition('loop');
  const graph = world.lanes!;
  const { x0, x1 } = tunnelSpan();

  it('a route from the tunnel floor to the overhead street carries the heights of its lanes', () => {
    const lane = graph.byId.get('V-7-5:F:0')!;
    const at = laneSample(lane, 100);
    const goal: NavigationGoal = { kind: 'career', label: 'overhead street', laneId: lane.id, s: 100, x: at.x, z: at.z };
    const route = buildNavigationRoute(graph, { x: 900, z: 803 }, world.periodMeters, goal);
    expect(route).not.toBeNull();
    // The car starts on the tunnel floor.
    expect(route!.points[0]!.y).toBeCloseTo(0, 6);
    // The route reaches the overhead street, which is well above the floor.
    const high = route!.points.filter((p) => (p.y ?? 0) > 10);
    expect(high.length).toBeGreaterThan(0);
    for (const p of high) {
      expect(p.x).toBeGreaterThan(x0 - 50);
      expect(p.x).toBeLessThan(x1 + 50);
    }
  });

  it('each ribbon vertex sits at its route point height plus the ribbon offset', () => {
    const lane = graph.byId.get('V-7-5:F:0')!;
    const at = laneSample(lane, 100);
    const goal: NavigationGoal = { kind: 'career', label: 'overhead street', laneId: lane.id, s: 100, x: at.x, z: at.z };
    const route = buildNavigationRoute(graph, { x: 900, z: 803 }, world.periodMeters, goal)!;
    const positions = ribbonPositions(route);
    const ys = new Set<number>();
    for (let k = 1; k < route.points.length; k += 1) {
      const a = route.points[k - 1]!;
      const b = route.points[k]!;
      if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-6) continue;
      ys.add(Math.round(((a.y ?? 0) + ROUTE_Y) * 1000));
      ys.add(Math.round(((b.y ?? 0) + ROUTE_Y) * 1000));
    }
    // Every ribbon height is one of the route heights, so none sits at ground under an overpass.
    const seen = new Set<number>();
    for (let v = 1; v < positions.length; v += 3) seen.add(Math.round(positions[v]! * 1000));
    for (const y of seen) expect(ys.has(y)).toBe(true);
    expect(Math.max(...seen)).toBeGreaterThan(10_000);
  });

  it('a flat route keeps the ribbon at ground level, as before', () => {
    const lane = graph.byId.get('H-6-6:R:0')!;
    const at = laneSample(lane, 50);
    const goal: NavigationGoal = { kind: 'career', label: 'tunnel', laneId: lane.id, s: 50, x: at.x, z: at.z };
    const route = buildNavigationRoute(graph, { x: 900, z: 803 }, world.periodMeters, goal)!;
    const positions = ribbonPositions(route);
    for (let v = 1; v < positions.length; v += 3) expect(positions[v]).toBeCloseTo(ROUTE_Y, 6);
  });
});
