/*
 * DEV-only QA races for the Stage 30 browser check. They are not shipped layouts: they are added to the race controller's
 * event list only in a DEV build, and only when the URL carries `qaRace=1`. Production builds never add them, and no
 * shipped event, gate, or marker changes. Each event reuses the sprint definition, with its own route anchors, zero
 * credit reward, and no legVia, so it still goes through buildRaceRoute and the normal approach, grid, and countdown.
 *
 * qa-stacked-deck: start on the elevated approach V-7-6:R:0 (s 89.8), checkpoint on the deck H-7-6-M:F:0 (s 90.5), finish
 * on the same deck (s 150). The checkpoint and the finish sit over the ground street H-7-6.
 * qa-stacked-ground: start on H-6-6:F:0 (s 150), checkpoint on the ground street H-7-6:F:0 (s 90.2), finish on it (s 150).
 * The checkpoint and the finish sit under the deck H-7-6-M.
 */
import { SPRINT_EASTSIDE } from './raceEvents';
import type { RaceEventDefinition } from './raceTypes';
import { laneSample, type LaneGraph } from '../traffic/laneGraph';

function qaEvent(
  id: string,
  name: string,
  start: { laneId: string; s: number },
  checkpoint: { laneId: string; s: number },
  finish: { laneId: string; s: number },
): RaceEventDefinition {
  return {
    ...SPRINT_EASTSIDE,
    id,
    name,
    summary: `QA route (${name}). Development build only.`,
    legVia: undefined,
    rewardCredits: 0,
    start: { id: 'start', label: 'Start', ...start },
    marker: { laneId: start.laneId, s: start.s, sideOffsetMeters: -11.5 },
    checkpoints: [{ id: 'cp-qa', label: 'QA checkpoint', ...checkpoint }],
    finish: { id: 'finish', label: 'Finish', ...finish },
  };
}

export const QA_STACKED_DECK_EVENT: RaceEventDefinition = /* @__PURE__ */ qaEvent(
  'qa-stacked-deck',
  'QA stacked deck',
  { laneId: 'V-7-6:R:0', s: 89.8 },
  { laneId: 'H-7-6-M:F:0', s: 90.5 },
  { laneId: 'H-7-6-M:F:0', s: 150 },
);

export const QA_STACKED_GROUND_EVENT: RaceEventDefinition = /* @__PURE__ */ qaEvent(
  'qa-stacked-ground',
  'QA stacked ground',
  { laneId: 'H-6-6:F:0', s: 150 },
  { laneId: 'H-7-6:F:0', s: 90.2 },
  { laneId: 'H-7-6:F:0', s: 150 },
);

/** The QA events for a URL. Empty unless `qaRace=1`. Callers must gate on a DEV build. */
export function qaRaceEvents(search: string): RaceEventDefinition[] {
  return new URLSearchParams(search).get('qaRace') === '1' ? [QA_STACKED_DECK_EVENT, QA_STACKED_GROUND_EVENT] : [];
}

/**
 * DEV-only QA start (Stage 31): ?qaRace=1&qaSpawn=laneId,station places the car at the start of a street segment, so a
 * QA run need not drive the whole route. It is not a teleport: the car starts there before play, and the route is still
 * driven and entered through the marker with E. Null unless qaRace=1, the lane is a street segment in the graph, and the
 * station is on it. The caller gates on a DEV build.
 */
export function qaSpawnOverride(
  search: string,
  graph: LaneGraph | null,
): { position: { x: number; y: number; z: number }; yawRadians: number } | null {
  const params = new URLSearchParams(search);
  if (params.get('qaRace') !== '1' || graph === null) return null;
  const raw = params.get('qaSpawn');
  if (raw === null) return null;
  const comma = raw.lastIndexOf(',');
  if (comma <= 0) return null;
  const lane = graph.byId.get(raw.slice(0, comma));
  const station = Number(raw.slice(comma + 1));
  if (!lane || lane.kind !== 'segment' || !Number.isFinite(station) || station < 0 || station > lane.lengthMeters) return null;
  const pose = laneSample(lane, station);
  return { position: { x: pose.x, y: 0, z: pose.z }, yawRadians: pose.heading };
}
