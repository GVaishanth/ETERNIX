import { RACE_OPPONENT_CAPACITY } from '../config/raceConfig';
import * as LAYOUT from './routeLayouts';
import { routeMarker } from './routeLayouts';
import type { RaceEventDefinition } from './raceTypes';

/*
 * Race event definitions (Part 6). Data only: no geometry and no simulation objects. Lanes and distances refer to the
 * road graph by id. buildRaceRoute validates every event against the graph; an invalid event is reported with ids and
 * is not started. To add an event, add an entry here and run the route tests.
 *
 * Marker sideOffsetMeters: distance from the road centre, positive to the right of travel, negative to the left.
 * Markers stand outside the drivable boundary (see RACE_CONFIG.markerMinSideOffsetMeters).
 */

/**
 * Eastside Sprint: one run from the south-west street to the south-east junction, through the centre column. Runs on
 * the city's street lanes only (no highway).
 */
export const SPRINT_EASTSIDE: RaceEventDefinition = {
  ...LAYOUT.LAYOUT_SPRINT_EASTSIDE,
  id: 'sprint-eastside',
  name: 'Eastside Sprint',
  summary: 'One run across the city centre, from the south-west street to the south-east corner. Two checkpoints, then the finish.',
  difficulty: 2,
  // Nine AI rivals: ten racers with the player, the full field (RACE_MIN_RACERS).
  opponentCount: RACE_OPPONENT_CAPACITY,
  opponentTopSpeedMps: 28,
  // 14.2 m/s over the 6.12 km route.
  timeLimitSeconds: 417,
  rewardCredits: 300,
  marker: routeMarker(LAYOUT.LAYOUT_SPRINT_EASTSIDE),
};

/**
 * Block Circuit: two laps around one city block (the 12-lane loop from H-1-0 east, north on V-2-0, west along H-1-1 and
 * H-0-1, south on V-0-0, and east along H-0-0 back to the start line). Each lap passes checkpoint A, then checkpoint B,
 * then the start/finish line, which closes the lap. The start line is also the finish: the race ends after the last lap.
 */
export const CIRCUIT_BLOCK: RaceEventDefinition = {
  ...LAYOUT.LAYOUT_CIRCUIT_BLOCK,
  id: 'circuit-block',
  name: 'Block Circuit',
  summary: 'Two laps of one city block. Pass both checkpoints every lap; a lap counts only after the start-finish line.',
  difficulty: 1,
  opponentCount: RACE_OPPONENT_CAPACITY,
  opponentTopSpeedMps: 28,
  timeLimitSeconds: null,
  rewardCredits: 400,
  marker: routeMarker(LAYOUT.LAYOUT_CIRCUIT_BLOCK),
};

/**
 * Seam Sprint: one run east across the loop's east seam (x = 4400 m, the same point as x = -1600 m, node 24 = node -6).
 * Start two streets short of the seam, checkpoint and finish just past it. It exists only on the looping world (`?world=loop`), and only in the
 * loop's race list (App). It is not a career event: its credits are free-roam credits, like the other free-roam races.
 */
export const SEAM_SPRINT: RaceEventDefinition = {
  ...LAYOUT.LAYOUT_SEAM_SPRINT,
  id: 'seam-sprint',
  name: 'Seam Sprint',
  summary: 'One run east across the loop seam, from the east side to the west side. Loop world only. One checkpoint, then the finish.',
  difficulty: 2,
  opponentCount: RACE_OPPONENT_CAPACITY,
  opponentTopSpeedMps: 28,
  // 14.2 m/s over the 6.93 km route.
  timeLimitSeconds: 488,
  rewardCredits: 300,
  marker: routeMarker(LAYOUT.LAYOUT_SEAM_SPRINT),
};

/** Races that exist only on the looping world. Appended to the race list by App when the world has a period. */
/**
 * The test circuit's race (the circuit world is under development, and is not yet joined to the city map). Two laps of
 * its forward loop: start and finish on S1, checkpoint A on S3, checkpoint B on S4. Its anchors are lanes of the circuit
 * network, so it is listed only on that world (App).
 */
export const CIRCUIT_TRACK_LAP: RaceEventDefinition = {
  id: 'circuit-track',
  name: 'Circuit Track',
  type: 'circuit',
  summary: 'Two laps of the test circuit. Pass both checkpoints every lap; a lap counts after the start-finish line.',
  difficulty: 1,
  start: { id: 'circuit-start', label: 'Start / finish', laneId: 'S1:F:0', s: 120 },
  checkpoints: [
    { id: 'circuit-a', label: 'Checkpoint A', laneId: 'S3:F:0', s: 100 },
    { id: 'circuit-b', label: 'Checkpoint B', laneId: 'S4:F:0', s: 120 },
  ],
  finish: { id: 'circuit-start', label: 'Start / finish', laneId: 'S1:F:0', s: 120 },
  laps: 2,
  opponentCount: 3,
  opponentTopSpeedMps: 25,
  timeLimitSeconds: null,
  rewardCredits: 200,
  marker: { laneId: 'S1:F:0', s: 120, sideOffsetMeters: 12 },
};

export const LOOP_RACE_EVENTS: readonly RaceEventDefinition[] = [SEAM_SPRINT];

export const RACE_EVENTS: readonly RaceEventDefinition[] = [SPRINT_EASTSIDE, CIRCUIT_BLOCK];

export function findRaceEvent(id: string): RaceEventDefinition | undefined {
  return RACE_EVENTS.find((event) => event.id === id);
}
