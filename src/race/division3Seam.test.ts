/*
 * Division 3 seam regression. The Highway Run crosses the loop seam (node 24, x = 4400 in the base domain). These tests drive
 * it, rather than only checking its polyline: once through the real RaceController and GameSimulation with traffic on, and
 * once with an ideal drive through the progress logic. Both must finish with every gate in order, no relocation, and no
 * recovery, and the car must really cross the seam.
 */
import { describe, expect, it } from 'vitest';
import { VEHICLE_CONFIG } from '../config/vehicleConfig';
import { FIXED_STEP_SECONDS } from '../config/simulationConfig';
import { GameSimulation } from '../engine/gameSimulation';
import { getWorldDefinition } from '../world/worlds';
import { WORLD_WRAP_CONFIG } from '../config/worldWrapConfig';
import { createTrafficRuntime, playerFootprintFromConfig } from '../traffic/trafficRuntime';
import { CAREER_RACE_EVENTS } from '../career/careerRaces';
import { RaceController } from './raceController';
import { roadElevationFor } from '../world/roadElevation';
import { createRacerProgress, refreshRouteDistance, stepRacerProgress } from './raceProgress';
import type { RaceRoute } from './raceRoute';
import type { InputState } from '../core/types';

const RACE_ID = 'career-highway-run-race';
/** The toll gate, two checkpoints, and the finish: four gates in all (routeLayouts.ts, LAYOUT_HIGHWAY_RUN). */
const HIGHWAY_RUN_GATES = 4;
/**
 * The simulation keeps the car's position unwrapped (it grows past the seam), while routes and lanes are stored in the
 * base domain [origin, origin + period). The driver therefore maps the car into the base domain before it matches the
 * polyline, and a crossing is a change in the wrap index.
 */
const ORIGIN = WORLD_WRAP_CONFIG.baseOriginMeters;
function baseOf(value: number, period: number): number {
  return ORIGIN + (((value - ORIGIN) % period) + period) % period;
}
function wrapIndexOf(value: number, period: number): number {
  return Math.floor((value - ORIGIN) / period);
}
const CRUISE_MPS = 22;
/** The driver brakes for a corner: when the route turns more than this within the look-ahead, it slows to CORNER_MPS. */
const CORNER_TURN_RADIANS = 0.25;
const CORNER_LOOK_METERS = 40;
const CORNER_MPS = 9;
const MAX_STEPS = 40000;

function eventOf(id: string) {
  const event = CAREER_RACE_EVENTS.find((candidate) => candidate.id === id);
  if (!event) throw new Error(`no race ${id}`);
  return event;
}

describe('Division 3 seam: the Highway Run is driven across the loop seam', () => {
  const world = getWorldDefinition('loop');
  if (!world.network || !world.lanes) throw new Error('loop world has no lanes');
  const period = world.periodMeters ?? 6000;

  it('a driven run through the real controller, with traffic on, finishes all three gates and crosses the seam', () => {
    const traffic = createTrafficRuntime(world.network!, world.lanes!, world.boundary, world.trafficScenario, playerFootprintFromConfig(VEHICLE_CONFIG), world.ambient);
    // The car rides the road's heights (the deck of the overpass, the bridge). Without them it sits at ground level.
    const sim = new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, traffic, elevation: roadElevationFor(world.lanes!) });
    const controller = new RaceController(sim, world.lanes!, world.boundary, [eventOf(RACE_ID)]);
    const entry = controller.entries[0];
    const route = controller.routes[0] as RaceRoute | undefined;
    expect(entry, 'the race is a valid entry').toBeDefined();
    expect(route, 'the race has a route').toBeDefined();
    if (!entry || !route) return;

    const { xs, zs, ds } = route.polyline;
    const n = xs.length;
    const lap = route.totalMeters;
    /** Heading of the polyline segment from point k to k+1, or null across the seam jump. */
    const segmentHeading = (k: number): number | null => {
      const j = (k + 1) % n;
      const dx = (xs[j] ?? 0) - (xs[k] ?? 0);
      const dz = (zs[j] ?? 0) - (zs[k] ?? 0);
      if (Math.hypot(dx, dz) > period / 2) return null;
      return Math.atan2(dx, dz);
    };
    const wb = VEHICLE_CONFIG.wheelbaseMeters;
    sim.placeVehicle({ x: xs[0] ?? 0, y: 0, z: zs[0] ?? 0 }, Math.atan2((xs[1] ?? 0) - (xs[0] ?? 0), (zs[1] ?? 0) - (zs[0] ?? 0)));
    controller.attach();

    let idx = 0;
    let confirmed = false;
    let crossed = false;
    let previousWrap = wrapIndexOf(sim.state.position.x, period);
    let steps = 0;
    while (steps < MAX_STEPS) {
      steps += 1;
      const state = entry.director.state;
      if (!confirmed && state === 'EVENT_APPROACH') confirmed = controller.confirm();
      if (state === 'FINISHED' || state === 'FAILED') break;

      const st = sim.state;
      const wrap = wrapIndexOf(st.position.x, period);
      if (wrap !== previousWrap) crossed = true;
      previousWrap = wrap;
      const x = baseOf(st.position.x, period);
      const z = st.position.z;

      // Nearest polyline point in a window around the last index. The polyline jumps by one period at the seam.
      let bestOffset = 0;
      let bestD = Infinity;
      for (let o = -30; o < 400; o += 1) {
        const k = (((idx + o) % n) + n) % n;
        const d = Math.hypot((xs[k] ?? 0) - x, (zs[k] ?? 0) - z);
        if (d < bestD) {
          bestD = d;
          bestOffset = o;
        }
      }
      idx = (((idx + bestOffset) % n) + n) % n;
      const arc = (a: number, b: number) => ((((ds[b] ?? 0) - (ds[a] ?? 0)) % lap) + lap) % lap;
      const look = 6 + 0.35 * Math.max(st.speed, 0);
      let t = idx;
      let travelled = 0;
      while (travelled < look) {
        const next = (t + 1) % n;
        travelled += arc(t, next);
        t = next;
        if (t === idx) break;
      }
      const tx = xs[t] ?? x;
      const tz = zs[t] ?? z;
      const rightX = Math.cos(st.yaw);
      const rightZ = -Math.sin(st.yaw);
      const fwdX = Math.sin(st.yaw);
      const fwdZ = Math.cos(st.yaw);
      const lateral = (tx - x) * rightX + (tz - z) * rightZ;
      const ahead = (tx - x) * fwdX + (tz - z) * fwdZ;
      const dist2 = lateral * lateral + ahead * ahead;
      const curvature = dist2 > 0 ? (2 * lateral) / dist2 : 0;
      const steer = Math.max(-1, Math.min(1, Math.atan(curvature * wb) / 0.45));
      // Corner speed: the route's heading now against its heading about CORNER_LOOK_METERS ahead (seam jumps are skipped).
      let turn = 0;
      {
        let ahead2 = 0;
        let k = idx;
        while (ahead2 < CORNER_LOOK_METERS) {
          const next = (k + 1) % n;
          ahead2 += arc(k, next);
          k = next;
          if (k === idx) break;
        }
        const h0 = segmentHeading(idx);
        const h1 = segmentHeading(k);
        if (h0 !== null && h1 !== null) turn = Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)));
      }
      const target = turn > CORNER_TURN_RADIANS ? CORNER_MPS : CRUISE_MPS;
      const input: InputState = {
        steer,
        throttle: st.speed < target ? 0.8 : 0,
        brake: st.speed > target + 3 ? 0.4 : 0,
        handbrake: 0,
      };
      sim.update(FIXED_STEP_SECONDS, input);
    }

    const player = entry.director.player;
    expect(entry.director.state, `state after ${steps} steps`).toBe('FINISHED');
    expect(confirmed).toBe(true);
    // The toll gate, two checkpoints, and the finish.
    expect(player?.gatesPassed).toBe(HIGHWAY_RUN_GATES);
    expect(player?.relocations ?? 0).toBe(0);
    expect(player?.outOfOrderCount ?? 0).toBe(0);
    expect(sim.recoveryCount).toBe(0);
    expect(crossed, 'the car crossed the seam').toBe(true);
    controller.detach();
  }, 300_000);

  it('an ideal drive along the polyline finishes across the seam with no relocation', () => {
    const event = eventOf(RACE_ID);
    const controller = new RaceController(new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation: roadElevationFor(world.lanes!) }), world.lanes!, world.boundary, [event]);
    const route = controller.routes[0] as RaceRoute | undefined;
    expect(route).toBeDefined();
    if (!route) return;
    const { xs, zs, ds } = route.polyline;
    const lap = route.totalMeters;
    const at = (distance: number) => {
      const m = ((distance % lap) + lap) % lap;
      let k = 0;
      while (k + 1 < ds.length && (ds[k + 1] ?? 0) <= m) k += 1;
      return { x: xs[k] ?? 0, z: zs[k] ?? 0 };
    };
    const start = at(0);
    const progress = createRacerProgress('p', 'player', 'Driver', start.x, start.z, 0);
    refreshRouteDistance(progress, route);
    let crossed = false;
    let previousX = start.x;
    let t = 0;
    let d = 0;
    let finished = false;
    while (t < 600 && !finished) {
      t += 0.1;
      d += 22 * 0.1;
      const p = at(d);
      if (Math.abs(p.x - previousX) > period / 2) crossed = true;
      previousX = p.x;
      const r = stepRacerProgress(progress, route, p.x, p.z, t, 1);
      if (r.finishedNow || progress.finished) finished = true;
    }
    expect(finished).toBe(true);
    expect(progress.gatesPassed).toBe(HIGHWAY_RUN_GATES);
    expect(progress.relocations).toBe(0);
    expect(progress.outOfOrderCount).toBe(0);
    expect(crossed, 'the ideal drive crossed the seam').toBe(true);
  });
});

describe('Division 3 seam: the polyline', () => {
  it('the Highway Run has exactly one seam jump, and it is about one period long', () => {
    const world = getWorldDefinition('loop');
    const controller = new RaceController(new GameSimulation(VEHICLE_CONFIG, { boundary: world.boundary, elevation: roadElevationFor(world.lanes!) }), world.lanes!, world.boundary, [eventOf(RACE_ID)]);
    const route = controller.routes[0] as RaceRoute;
    const period = world.periodMeters ?? 6000;
    let jumps = 0;
    for (let i = 1; i < route.polyline.xs.length; i += 1) {
      const step = Math.hypot((route.polyline.xs[i] ?? 0) - (route.polyline.xs[i - 1] ?? 0), (route.polyline.zs[i] ?? 0) - (route.polyline.zs[i - 1] ?? 0));
      if (step > period / 2) jumps += 1;
    }
    expect(jumps).toBe(1);
  });
});
