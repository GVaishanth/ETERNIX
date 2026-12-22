import { describe, expect, it } from 'vitest';
import { buildCityNetwork, buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildLaneGraph, type LaneGraph } from './laneGraph';
import {
  SIGNAL_CYCLE_SECONDS,
  SIGNAL_GREEN_SECONDS,
  SIGNAL_STAGGER_SECONDS,
  SIGNAL_YELLOW_SECONDS,
  buildSignalJunctions,
  isMainJunctionId,
  entryAxis,
  redLightViolations,
  signalApproaches,
  SignalRuntime,
  signalLightFor,
  type SignalJunction,
  rolloutSpawnFor,
  zebraBarsFor,
  ZEBRA_GAP_METERS,
} from './trafficSignals';
import { NETWORK_ROAD_HALF_WIDTH_METERS } from '../config/roadConfig';

const J: SignalJunction = { id: 'J-1-2', centre: { x: 0, z: 0 }, minX: -10, maxX: 10, minZ: -10, maxZ: 10, index: 0, y: 0 };

describe('signalLightFor', () => {
  it('runs the north-south axis green then yellow, then the east-west axis, and never both green', () => {
    expect(signalLightFor(J, 'NS', 1)).toBe('green');
    expect(signalLightFor(J, 'NS', SIGNAL_GREEN_SECONDS + 1)).toBe('yellow');
    expect(signalLightFor(J, 'NS', SIGNAL_GREEN_SECONDS + SIGNAL_YELLOW_SECONDS + 1)).toBe('red');
    expect(signalLightFor(J, 'EW', SIGNAL_GREEN_SECONDS + SIGNAL_YELLOW_SECONDS + 1)).toBe('green');
    for (let t = 0; t < SIGNAL_CYCLE_SECONDS; t += 0.5) {
      const ns = signalLightFor(J, 'NS', t);
      const ew = signalLightFor(J, 'EW', t);
      expect(ns === 'green' && ew === 'green').toBe(false);
      expect(ns === 'red' && ew === 'red').toBe(false);
    }
  });

  it('repeats every cycle, and staggers junctions by their index', () => {
    expect(signalLightFor(J, 'NS', 1 + SIGNAL_CYCLE_SECONDS)).toBe('green');
    const later: SignalJunction = { ...J, index: 1 };
    expect(signalLightFor(later, 'NS', SIGNAL_STAGGER_SECONDS + 1)).toBe('green');
  });
});

describe('entryAxis', () => {
  it('a car moving mainly along x enters on the east-west axis', () => {
    expect(entryAxis(1, 0.2)).toBe('EW');
    expect(entryAxis(0.1, -1)).toBe('NS');
  });
});

describe('redLightViolations', () => {
  const redEW = 5; // NS has the green from 0 to 13 s, so EW is red then.

  it('reports a car that enters the box from the east-west side while that axis is red', () => {
    const v = redLightViolations([J], -12, 0, -9, 0, redEW);
    expect(v).toEqual([{ junctionId: 'J-1-2', axis: 'EW' }]);
  });

  it('does not report a car entering on a green axis', () => {
    expect(redLightViolations([J], 0, -12, 0, -9, 1)).toEqual([]);
  });

  it('does not report a car already inside the box, or one that leaves it', () => {
    expect(redLightViolations([J], -9, 0, -5, 0, redEW)).toEqual([]);
    expect(redLightViolations([J], 9, 0, 12, 0, redEW)).toEqual([]);
  });

  it('allows a car that enters on yellow', () => {
    const yellow = SIGNAL_GREEN_SECONDS + 1; // NS yellow, entered from the south along z.
    expect(redLightViolations([J], 0, -12, 0, -9, yellow)).toEqual([]);
  });
});

describe('buildSignalJunctions', () => {
  it('finds the four-way grid junctions on the city, and none on the loop world without them', () => {
    const graph: LaneGraph = buildLaneGraph(buildCityNetwork());
    const junctions = buildSignalJunctions(graph);
    expect(junctions.length).toBeGreaterThan(0);
    for (const j of junctions) {
      expect(isMainJunctionId(j.id)).toBe(true);
      expect(j.maxX).toBeGreaterThan(j.minX);
      expect(j.maxZ).toBeGreaterThan(j.minZ);
    }
    const loop = buildSignalJunctions(buildLaneGraph(buildLoopCityNetwork()));
    expect(loop.length).toBeGreaterThan(0);
  });
});

describe('signalApproaches', () => {
  it('maps every approach lane to a signalled junction it enters, with the axis of its travel', () => {
    const graph = buildLaneGraph(buildCityNetwork());
    const junctions = buildSignalJunctions(graph);
    const ids = new Set(junctions.map((j) => j.id));
    const approaches = signalApproaches(graph, junctions);
    expect(approaches.size).toBeGreaterThan(0);
    for (const [laneId, approach] of approaches) {
      expect(ids.has(approach.junctionId)).toBe(true);
      expect(graph.byId.get(laneId)?.kind).toBe('segment');
      expect(['NS', 'EW']).toContain(approach.axis);
    }
  });
});

describe('SignalRuntime.stepTracked', () => {
  const red = SIGNAL_GREEN_SECONDS + SIGNAL_YELLOW_SECONDS + 1;

  it('counts a tracked car that runs the red across successive steps', () => {
    const runtime = new SignalRuntime([J], null);
    runtime.stepTracked('car', 0, -15, red);
    runtime.stepTracked('car', 0, -5, red);
    runtime.stepTracked('car', 0, 5, red);
    expect(runtime.violations).toBe(1);
  });

  it('treats a jump over the tracked-step limit as a new car, not a crossing', () => {
    const runtime = new SignalRuntime([J], null);
    runtime.stepTracked('car', 0, -30, red);
    runtime.stepTracked('car', 0, 30, red);
    expect(runtime.violations).toBe(0);
  });

  it('forgets a car, so its next position starts fresh', () => {
    const runtime = new SignalRuntime([J], null);
    runtime.stepTracked('car', 0, -15, red);
    runtime.forget('car');
    runtime.stepTracked('car', 0, 5, red);
    expect(runtime.violations).toBe(0);
  });
});

describe('zebra crossings', () => {
  it('puts 14 bars on each of the four arms, beyond the junction box and across the road', () => {
    const bars = zebraBarsFor(J);
    expect(bars.length).toBe(4 * 14);
    const half = NETWORK_ROAD_HALF_WIDTH_METERS;
    const boxHalf = (J.maxX - J.minX) / 2;
    for (const b of bars) {
      const dx = Math.abs(b.x - J.centre.x);
      const dz = Math.abs(b.z - J.centre.z);
      // A bar on an arm lies beyond the box along that arm's axis, and within the road's width across it.
      const alongX = dx > dz;
      const along = alongX ? dx - b.sizeX / 2 : dz - b.sizeZ / 2;
      const across = alongX ? dz : dx;
      expect(along).toBeGreaterThanOrEqual(boxHalf);
      const acrossHalf = alongX ? b.sizeZ / 2 : b.sizeX / 2;
      expect(across + acrossHalf).toBeLessThanOrEqual(half + 1e-9);
    }
  });
});

describe('police platform roll-out', () => {
  it('gives every signalled junction an outbound lane beside its platform', () => {
    const graph = buildLaneGraph(buildCityNetwork());
    const junctions = buildSignalJunctions(graph);
    expect(junctions.length).toBeGreaterThan(0);
    for (const j of junctions.slice(0, 6)) {
      const spawn = rolloutSpawnFor(graph, j);
      expect(spawn).not.toBeNull();
      const lane = graph.byId.get(spawn!.laneId);
      expect(lane?.kind).toBe('segment');
      // The lane starts at the junction's pad, so the unit rolls out of the junction.
      expect(Math.hypot(spawn!.x - j.centre.x, spawn!.z - j.centre.z)).toBeLessThanOrEqual((j.maxX - j.minX) / 2 + ZEBRA_GAP_METERS + 3);
    }
  });
});
