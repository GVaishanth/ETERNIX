import { describe, expect, it } from 'vitest';
import { buildCityNetwork } from '../world/city/cityNetwork';
import { buildLaneGraph, laneSample, type LaneGraph } from '../traffic/laneGraph';
import { buildRaceRoute } from './raceRoute';
import { QA_STACKED_DECK_EVENT, qaSpawnOverride } from './qaRaceFixture';
import { RaceTelemetryRecorder, telemetryTargets, type TelemetryBar, type TelemetryContext, type TelemetrySnapshot } from './qaRaceTelemetry';
import { RACE_CONFIG } from '../config/raceConfig';

// Production route and lane graph, the same ones the Stage 30 run used. Nothing is copied or hand-built here.
const graph: LaneGraph = buildLaneGraph(buildCityNetwork());
const built = buildRaceRoute(QA_STACKED_DECK_EVENT, graph);
const route = built.route!;
const targets = telemetryTargets(QA_STACKED_DECK_EVENT, route);

const deckBar = (overrides: Partial<TelemetryBar> = {}): TelemetryBar => ({
  visible: true,
  simX: 1100.7,
  simZ: 800,
  heightMeters: 22.78,
  barWorldY: 22.78,
  ...overrides,
});

function snap(phase: string, nextGate: string | null, raceSeconds: number, gatesPassed: number): TelemetrySnapshot {
  return { phase, nextGate, raceSeconds, playerTrace: { gatesPassed } };
}

describe('telemetryTargets (production route, real anchors)', () => {
  it('pairs each route gate with its lane anchor and route height', () => {
    expect(built.valid).toBe(true);
    expect(targets.map((t) => t.id)).toEqual(['cp-qa', 'finish']);
    expect(targets[0]).toMatchObject({ laneId: 'H-7-6-M:F:0', station: 90.5, label: 'QA checkpoint' });
    expect(targets[1]).toMatchObject({ laneId: 'H-7-6-M:F:0', station: 150, label: 'Finish' });
    expect(targets[0]?.heightMeters).toBeCloseTo(22.783, 2);
    expect(targets[1]?.heightMeters).toBeCloseTo(25.599, 2);
    expect(targets[0]?.x).toBeCloseTo(1100.7, 6);
    expect(targets[0]?.z).toBeCloseTo(800, 6);
  });
});

describe('RaceTelemetryRecorder (controller transitions only)', () => {
  function runRace(ctx: (gates: number) => Partial<TelemetryContext>) {
    const recorder = new RaceTelemetryRecorder();
    const base = (): TelemetryContext => ({ raceId: 'qa-stacked-deck', targets, readBar: () => deckBar(), wallMs: 0, ...ctx(0) });
    const steps: Array<[TelemetrySnapshot, Partial<TelemetryContext>]> = [
      [snap('EVENT_APPROACH', null, 0, 0), {}],
      [snap('COUNTDOWN', 'QA checkpoint', 0, 0), {}],
      [snap('COUNTDOWN', 'QA checkpoint', 1.5, 0), {}],
      [snap('RACING', 'QA checkpoint', 3, 0), {}],
      [snap('RACING', 'Finish', 19.2, 1), {}],
      [snap('FINISHED', 'QA checkpoint', 41.7, 2), {}],
    ];
    for (const [s, extra] of steps) recorder.observe(s, { ...base(), ...extra });
    return recorder.rows;
  }

  it('records entry, countdown, racing, checkpoint, next target, finish, in order', () => {
    const rows = runRace(() => ({}));
    expect(rows.map((r) => r.event)).toEqual([
      'race-entered',
      'target-active',
      'countdown-completed',
      'racing-entered',
      'checkpoint-acknowledged',
      'next-target-active',
      'finish-acknowledged',
      'race-finished',
    ]);
  });

  it('records the checkpoint acknowledgement with its target, height, bar Y, and phases', () => {
    const cp = runRace(() => ({})).find((r) => r.event === 'checkpoint-acknowledged')!;
    expect(cp).toMatchObject({
      raceId: 'qa-stacked-deck',
      checkpointId: 'cp-qa',
      laneId: 'H-7-6-M:F:0',
      station: 90.5,
      barMatchesTarget: true,
      phaseBefore: 'RACING',
      phaseAfter: 'RACING',
      raceSeconds: 19.2,
    });
    expect(cp.expectedHeightMeters).toBeCloseTo(22.783, 2);
    expect(cp.gateHeightMeters).toBeCloseTo(22.78, 2);
    expect(cp.barWorldY).toBeCloseTo(22.78, 2);
  });

  it('records the finish once, and no target after the race is over', () => {
    const rows = runRace(() => ({}));
    const finish = rows.find((r) => r.event === 'finish-acknowledged')!;
    expect(finish).toMatchObject({ checkpointId: 'finish', laneId: 'H-7-6-M:F:0', station: 150, phaseAfter: 'FINISHED' });
    expect(rows.filter((r) => r.event === 'race-finished')).toHaveLength(1);
    const last = rows[rows.length - 1]!;
    expect(last.event).toBe('race-finished');
    expect(last.checkpointId).toBeNull();
  });

  it('reports barMatchesTarget false when the drawn bar is at another point', () => {
    const recorder = new RaceTelemetryRecorder();
    const ctx: TelemetryContext = { raceId: 'qa-stacked-deck', targets, readBar: () => deckBar({ simX: 1104, simZ: 800 }), wallMs: 0 };
    recorder.observe(snap('COUNTDOWN', null, 0, 0), ctx);
    recorder.observe(snap('COUNTDOWN', 'QA checkpoint', 0, 0), ctx);
    const active = recorder.rows.find((r) => r.event === 'target-active')!;
    expect(active.barMatchesTarget).toBe(false);
  });

  it('counts a checkpoint only when the controller gatesPassed rises', () => {
    const recorder = new RaceTelemetryRecorder();
    const ctx: TelemetryContext = { raceId: 'qa-stacked-deck', targets, readBar: () => null, wallMs: 0 };
    recorder.observe(snap('RACING', 'QA checkpoint', 3, 0), ctx);
    recorder.observe(snap('RACING', 'QA checkpoint', 4, 0), ctx);
    recorder.observe(snap('RACING', 'QA checkpoint', 5, 0), ctx);
    expect(recorder.rows.filter((r) => r.event.includes('acknowledged'))).toHaveLength(0);
  });
});

describe('qaSpawnOverride (DEV QA start on a street lane)', () => {
  const spawnLane = 'H-5-7:F:0';

  it('is null without qaRace=1, on a connector, off the lane, or unknown', () => {
    expect(qaSpawnOverride(`?qaSpawn=${spawnLane},0`, graph)).toBeNull();
    expect(qaSpawnOverride(`?qaRace=1&qaSpawn=NOPE:F:0,0`, graph)).toBeNull();
    const connector = [...graph.lanes].find((l) => l.kind === 'connector');
    expect(connector).toBeDefined();
    expect(qaSpawnOverride(`?qaRace=1&qaSpawn=${connector!.id},1`, graph)).toBeNull();
    const lane = graph.byId.get(spawnLane)!;
    expect(qaSpawnOverride(`?qaRace=1&qaSpawn=${spawnLane},${lane.lengthMeters + 5}`, graph)).toBeNull();
    expect(qaSpawnOverride(`?qaRace=1&qaSpawn=${spawnLane},NaN`, graph)).toBeNull();
  });

  it('places the car on the lane at the station, with the lane heading in the car yaw convention', () => {
    const lane = graph.byId.get(spawnLane)!;
    const spawn = qaSpawnOverride(`?qaRace=1&qaSpawn=${spawnLane},0`, graph)!;
    const p0 = laneSample(lane, 0);
    const p1 = laneSample(lane, 1);
    expect(spawn.position.x).toBeCloseTo(p0.x, 6);
    expect(spawn.position.z).toBeCloseTo(p0.z, 6);
    // The car moves along (sin yaw, cos yaw), so the yaw must point at the next sample.
    const yawFromSamples = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    expect(Math.cos(spawn.yawRadians - yawFromSamples)).toBeGreaterThan(0.999);
  });

  it('starts outside the approach radius and drives to the Stage 30 marker lane through street lanes', () => {
    const spawn = qaSpawnOverride(`?qaRace=1&qaSpawn=${spawnLane},0`, graph)!;
    const marker = route.marker;
    const dMarker = Math.hypot(spawn.position.x - marker.x, spawn.position.z - marker.z);
    expect(dMarker).toBeGreaterThan(RACE_CONFIG.approachRadiusMeters);
    // Breadth-first over successors from the spawn lane to the start lane.
    const seen = new Set<string>([spawnLane]);
    const queue = [spawnLane];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (id === 'V-7-6:R:0') break;
      for (const next of graph.byId.get(id)?.successorIds ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.has('V-7-6:R:0')).toBe(true);
  });
});
