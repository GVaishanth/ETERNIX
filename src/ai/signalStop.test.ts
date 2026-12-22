import { describe, expect, it } from 'vitest';
import { FIXED_STEP_SECONDS } from '../config/simulationConfig';
import { TRAFFIC_CONFIG } from '../config/trafficConfig';
import { buildRoadBoundary } from '../simulation/roadBoundary';
import { groundBoxFromPose, type GroundBox } from '../simulation/obb';
import { buildCircuitNetwork } from '../world/circuitNetwork';
import { buildLaneGraph, laneSample } from '../traffic/laneGraph';
import { OpponentSystem, type OpponentSpec } from './aiOpponents';

/*
 * A red light stops an opponent at its stop line (planned step 4). Driven here with a fake light: a box across the lane
 * at 120 m, shown red for a while, then green. The opponent stops before it, stays put past the recycle time, and drives
 * on when the light turns green.
 */

const network = buildCircuitNetwork();
const graph = buildLaneGraph(network);
const boundary = buildRoadBoundary(network);
const LANE = 'S1:F:0';
const LINE_S = 120;

function stopBox(): GroundBox {
  const lane = graph.byId.get(LANE);
  if (!lane) throw new Error('lane');
  const pose = laneSample(lane, LINE_S);
  return groundBoxFromPose(pose.x, pose.z, pose.heading, 0.5, 0.5, 1.8);
}

const spec: OpponentSpec = { typeId: 'sedan', laneId: LANE, s: 20, speedMps: 14, colourIndex: 0 };

describe('opponent stops at a red light', () => {
  it('stops before the stop line on red, does not recycle while it waits, and drives on when the light is green', () => {
    const system = new OpponentSystem(graph, boundary, [spec]);
    let red = true;
    system.setSignalStops(() => (red ? stopBox() : null));
    const opponent = system.opponents[0];
    if (!opponent) throw new Error('no opponent');
    // Long enough for the stall recycle time, several times over.
    const redSteps = Math.ceil((TRAFFIC_CONFIG.obstacle.stallRecycleSeconds * 3) / FIXED_STEP_SECONDS);
    for (let step = 0; step < redSteps; step += 1) system.integrate(FIXED_STEP_SECONDS, []);
    expect(system.recycles).toBe(0);
    expect(system.opponents[0]?.driver.route.s ?? Infinity).toBeLessThan(LINE_S);
    expect(Math.abs(opponent.state.speed)).toBeLessThan(0.5);

    red = false;
    for (let step = 0; step < 60 * 15; step += 1) system.integrate(FIXED_STEP_SECONDS, []);
    // Past the line: it is on a later lane, or further along this one.
    const route = system.opponents[0]?.driver.route;
    expect(route !== undefined && (route.laneId !== LANE || route.s > LINE_S)).toBe(true);
  });
});
