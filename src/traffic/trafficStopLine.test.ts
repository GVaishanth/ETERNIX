import { describe, expect, it } from 'vitest';
import { FIXED_STEP_SECONDS } from '../config/simulationConfig';
import { VEHICLE_CONFIG } from '../config/vehicleConfig';
import { getWorldDefinition } from '../world/worlds';
import { laneSample, type LanePath } from './laneGraph';
import { createTrafficRuntime, playerFootprintFromConfig, type TrafficRuntime } from './trafficRuntime';
import { buildSignalJunctions, signalApproaches, signalLightFor, type SignalAxis, type SignalJunction, type SignalLight } from './trafficSignals';
import type { PlayerPose } from './trafficSystem';

/*
 * Ambient traffic and the red light (planned step 1). A car on a signalled approach lane stops at the stop line on red,
 * and drives through on green. The player is parked at the start of the lane, behind the car, so the car is not recycled.
 */

const HOLD_SECONDS = 12;

interface Approach {
  runtime: TrafficRuntime;
  laneId: string;
  lane: LanePath;
  junction: SignalJunction;
  axis: SignalAxis;
}

function firstApproach(): Approach {
  const world = getWorldDefinition('city');
  const graph = world.lanes;
  const network = world.network;
  const boundary = world.boundary;
  if (!graph || !network || !boundary) throw new Error('city world incomplete');
  const junctions = buildSignalJunctions(graph);
  const byId = new Map(junctions.map((j) => [j.id, j]));
  // A lane long enough to start a car 60 m before its stop line.
  let found: { laneId: string; approach: { junctionId: string; axis: SignalAxis }; lane: LanePath } | null = null;
  for (const [laneId, approach] of signalApproaches(graph, junctions)) {
    const lane = graph.byId.get(laneId) as LanePath | undefined;
    if (lane && lane.lengthMeters >= 80) {
      found = { laneId, approach, lane };
      break;
    }
  }
  if (!found) throw new Error('no signalled approach lane of 80 m');
  const { laneId, approach, lane } = found;
  const junction = byId.get(approach.junctionId);
  if (!junction) throw new Error('approach lane has no junction');
  const runtime = createTrafficRuntime(network, graph, boundary, [], playerFootprintFromConfig(VEHICLE_CONFIG));
  return { runtime, laneId, lane, junction, axis: approach.axis };
}

/** The first time at or after `from` when the axis shows `light` for `seconds` without a change. */
function holdStart(junction: SignalJunction, axis: SignalAxis, light: SignalLight, seconds: number): number {
  for (let t = 0; t < 200; t += 0.05) {
    let held = true;
    for (let u = t; u < t + seconds; u += 0.05) {
      if (signalLightFor(junction, axis, u) !== light) {
        held = false;
        break;
      }
    }
    if (held) return t;
  }
  throw new Error(`no ${light} window`);
}

/** Runs the system to `startSeconds` on the simulation clock, then drops a car 60 m before the stop line. */
function runApproach(light: SignalLight): { laneId: string; lengthMeters: number; s: number; speed: number; laneIdAfter: string | null } {
  const approach = firstApproach();
  const origin = laneSample(approach.lane, 0);
  const player: PlayerPose = { x: origin.x, z: origin.z, yaw: origin.heading + Math.PI, speed: 0 };
  const start = holdStart(approach.junction, approach.axis, light, HOLD_SECONDS + 1) + 0.5;
  const steps = Math.round(start / FIXED_STEP_SECONDS);
  for (let i = 0; i < steps; i += 1) approach.runtime.system.step(FIXED_STEP_SECONDS, player);
  const lengthMeters = approach.lane.lengthMeters;
  const result = approach.runtime.system.spawn(
    { typeId: 'sedan', laneId: approach.laneId, s: lengthMeters - 60, speedMps: 10, cruiseSpeedMps: 10 },
    player,
  );
  expect(result.ok).toBe(true);
  const steps2 = Math.round((HOLD_SECONDS / FIXED_STEP_SECONDS));
  for (let i = 0; i < steps2; i += 1) approach.runtime.system.step(FIXED_STEP_SECONDS, player);
  const car = approach.runtime.system.vehicles.find((v) => v.active);
  if (!car) throw new Error('car not active');
  return { laneId: approach.laneId, lengthMeters, s: car.s, speed: car.speed, laneIdAfter: car.laneId };
}

describe('traffic stops at a red light (ambient)', () => {
  it('a car on a red approach stops short of the stop line and stays on its lane', () => {
    const result = runApproach('red');
    expect(result.laneIdAfter).toBe(result.laneId);
    expect(result.s).toBeLessThan(result.lengthMeters);
    expect(result.speed).toBeLessThan(0.5);
  });

  it('a car on a green approach drives through the junction', () => {
    const result = runApproach('green');
    expect(result.laneIdAfter).not.toBe(result.laneId);
  });
});

/** Steps the system to the start of a held `light` window on the approach, and returns the stop-line box for it. */
function stopBoxAt(light: SignalLight): ReturnType<TrafficRuntime['system']['stopLineBox']> {
  const approach = firstApproach();
  const origin = laneSample(approach.lane, 0);
  const player: PlayerPose = { x: origin.x, z: origin.z, yaw: origin.heading + Math.PI, speed: 0 };
  const start = holdStart(approach.junction, approach.axis, light, HOLD_SECONDS + 1) + 0.5;
  const steps = Math.round(start / FIXED_STEP_SECONDS);
  for (let i = 0; i < steps; i += 1) approach.runtime.system.step(FIXED_STEP_SECONDS, player);
  return approach.runtime.system.stopLineBox(approach.laneId);
}

describe('stop-line box for AI drivers at a red light (planned step 4)', () => {
  it('is a box across the lane on a red approach, and null on a green approach', () => {
    expect(stopBoxAt('red')).not.toBeNull();
    expect(stopBoxAt('green')).toBeNull();
  });
});
