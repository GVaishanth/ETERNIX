/*
 * Race definitions for career events (Part 9). These are data, built on the existing Sprint and Circuit routes. Each
 * career race has its own marker, so a free-roam race and a career race never share a marker and can never be
 * confused. The shared race code runs them with no career-specific branch.
 *
 * Opponent pace is set in opponentTopSpeedMps, scaled by difficulty (RACE_DIFFICULTY_SPEED_FACTOR). The rival's
 * vehicle in the catalogue is presentation only. Rivals drive the shared AI, not that vehicle's handling.
 */
import * as LAYOUT from '../race/routeLayouts';
import { routeMarker, type RouteLayout } from '../race/routeLayouts';
import { RACE_MIN_RACERS } from '../config/raceConfig';
import type { RaceEventDefinition } from '../race/raceTypes';
import type { TrafficTypeId } from '../traffic/trafficTypes';
import { CAREER_EVENTS, RIVALS, rivalById } from './careerCatalogue';

export const CAREER_WARMUP_RACE_ID = 'career-warmup-race';

/** The Clock Run's id. It is the one career race with no rivals: a solo time trial, which the full-field rule does not apply to. */
export const CAREER_CLOCK_RACE_ID = 'career-clock-race';

/** Rivals in every career race other than the Clock Run: the named rival or first challenger, plus generic racers. */
const RACE_MIN_OPPONENTS = RACE_MIN_RACERS - 1;

/**
 * Race ids for the rival challenges, keyed by rival id. Each career race has its own path (routeLayouts.ts). The path
 * is what makes two races different, so no two career races share one.
 */
const RIVAL_RACE_IDS: Readonly<Record<string, string>> = {
  'mara-quill': 'rival-mara-race',
  'teo-varga': 'rival-teo-race',
  'juno-ashdown': 'rival-juno-race',
  'kai-mensah': 'rival-kai-race',
  'ren-adair': 'rival-adair-race',
};

/** The rival's car as a traffic shape, for the AI model. Presentation only. */
const RIVAL_BODY: Readonly<Record<string, TrafficTypeId>> = {
  'mara-quill': 'compact',
  'teo-varga': 'sedan',
  'juno-ashdown': 'suv',
  'kai-mensah': 'sedan',
  'ren-adair': 'sedan',
};

interface RivalRaceTuning {
  readonly difficulty: 1 | 2 | 3;
  readonly opponentTopSpeedMps: number;
  readonly rewardCredits: number;
  /** The race's own path. The marker is placed on its start line. */
  readonly route: RouteLayout;
  /** Traffic keeps running on the route for this race (Division 2). */
  readonly trafficOnRoute?: boolean;
}

/** Tuning for each rival's race. The first rival is the easiest, so a new player can win it. */
const RIVAL_TUNING: Readonly<Record<string, RivalRaceTuning>> = {
  'mara-quill': { difficulty: 1, opponentTopSpeedMps: 23, rewardCredits: 300, route: LAYOUT.LAYOUT_MARA },
  'teo-varga': { difficulty: 2, opponentTopSpeedMps: 23, rewardCredits: 400, route: LAYOUT.LAYOUT_TEO_COMMERCIAL },
  'juno-ashdown': { difficulty: 2, opponentTopSpeedMps: 28, rewardCredits: 350, route: LAYOUT.LAYOUT_JUNO_HIGHWAY },
  'kai-mensah': { difficulty: 3, opponentTopSpeedMps: 30, rewardCredits: 500, route: LAYOUT.LAYOUT_KAI_DOWNTOWN },
  // Ren's cap at the back of the grid (30.8 x 1.08 x 2.5) stays under the 300 km/h top speed of the fastest car.
  'ren-adair': { difficulty: 3, opponentTopSpeedMps: 30.8, rewardCredits: 800, route: LAYOUT.LAYOUT_REN_TOWER, trafficOnRoute: true },
};

function warmupRace(): RaceEventDefinition {
  const event = CAREER_EVENTS.find((candidate) => candidate.id === 'career-warmup');
  return {
    ...LAYOUT.LAYOUT_WARMUP,
    id: CAREER_WARMUP_RACE_ID,
    name: event?.title ?? 'Harbour Warm-Up',
    summary: event?.summary ?? 'A short run across the south edge of the city.',
    difficulty: 1,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Pier Racer', typeId: 'compact' }],
    opponentTopSpeedMps: 21,
    rewardCredits: 150,
    marker: routeMarker(LAYOUT.LAYOUT_WARMUP),
  };
}

function rivalRace(rivalId: string): RaceEventDefinition {
  const rival = rivalById(rivalId);
  const tuning = RIVAL_TUNING[rivalId];
  const raceId = RIVAL_RACE_IDS[rivalId];
  const challenge = CAREER_EVENTS.find((event) => event.rivalId === rivalId);
  if (!rival || !tuning || !raceId || !challenge) throw new Error(`career race: no rival definition for "${rivalId}"`);
  return {
    ...tuning.route,
    id: raceId,
    name: challenge.title,
    summary: `${rival.name} is on the line. ${challenge.summary}`,
    difficulty: tuning.difficulty,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: rival.name, typeId: RIVAL_BODY[rivalId] ?? 'sedan' }],
    opponentTopSpeedMps: tuning.opponentTopSpeedMps,
    rewardCredits: tuning.rewardCredits,
    marker: routeMarker(tuning.route),
    ...(tuning.trafficOnRoute ? { trafficOnRoute: true } : {}),
  };
}

/** Division 1 races that are not rival challenges. Each has its own marker, so no two career events share a beacon. */
function blockLapsRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_BLOCK_WEST,
    id: 'career-block-race',
    name: 'Block Laps',
    summary: 'Two laps of a residential block on the west side, with one local racer.',
    difficulty: 1,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Northline Regular', typeId: 'compact' }],
    opponentTopSpeedMps: 21,
    rewardCredits: 200,
    marker: routeMarker(LAYOUT.LAYOUT_BLOCK_WEST),
  };
}

/**
 * The checkpoint challenge: the Eastside route with a time limit. A timeout ends the attempt as a failure, so the limit is
 * part of the event, enforced by the shared race engine.
 */
function checkpointRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_CHECKPOINT_WEST,
    id: 'career-checkpoint-race',
    name: 'Checkpoint Run',
    summary: 'Both checkpoints and the finish within 418 seconds, with one racer on the route.',
    difficulty: 2,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Market Racer', typeId: 'sedan' }],
    opponentTopSpeedMps: 23,
    // 14.2 m/s over the 5.93 km route.
    timeLimitSeconds: 418,
    rewardCredits: 250,
    marker: routeMarker(LAYOUT.LAYOUT_CHECKPOINT_WEST),
  };
}

/**
 * The clock run: a countryside route alone. No opponents and no time limit. The finish time is what is recorded. Its
 * race credits are modest, so a replay cannot be a credit farm.
 */
function clockRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_CLOCK_COUNTRY,
    id: CAREER_CLOCK_RACE_ID,
    name: 'Clock Run',
    summary: 'A countryside run in the south-east, driven alone against the clock.',
    difficulty: 1,
    opponentCount: 0,
    opponents: [],
    opponentTopSpeedMps: 0,
    timeLimitSeconds: null,
    rewardCredits: 100,
    marker: routeMarker(LAYOUT.LAYOUT_CLOCK_COUNTRY),
  };
}

/** Division 2 races (Urban Syndicate). Traffic keeps running on the route for each. Each has its own marker. */
function warehouseRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_WAREHOUSE,
    id: 'career-warehouse-race',
    name: 'Warehouse Circuit',
    summary: 'Two laps of a hillside block with traffic on the road and one local racer.',
    difficulty: 3,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Freight Racer', typeId: 'sedan' }],
    opponentTopSpeedMps: 27,
    rewardCredits: 300,
    marker: routeMarker(LAYOUT.LAYOUT_WAREHOUSE),
    trafficOnRoute: true,
  };
}

function seamRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_SEAM_RIDGE,
    id: 'career-seam-race',
    name: 'Seam Run',
    summary: 'One run along the Seam, with traffic on the road.',
    difficulty: 3,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Seam Courier', typeId: 'compact' }],
    opponentTopSpeedMps: 27,
    rewardCredits: 300,
    marker: routeMarker(LAYOUT.LAYOUT_SEAM_RIDGE),
    trafficOnRoute: true,
  };
}

/** Tight Corners: a switchback run with a 210 second limit, and traffic on the road. */
function tightCornersRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_TIGHT_CORNERS,
    id: 'career-tight-race',
    name: 'Tight Corners',
    summary: 'Both checkpoints and the finish within 430 seconds, with traffic on the road.',
    difficulty: 3,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Corner Racer', typeId: 'sedan' }],
    opponentTopSpeedMps: 29,
    // 14.2 m/s over the 6.11 km route.
    timeLimitSeconds: 430,
    rewardCredits: 350,
    marker: routeMarker(LAYOUT.LAYOUT_TIGHT_CORNERS),
    trafficOnRoute: true,
  };
}

/** Ridge Circuit (Division 2): two laps of the hillside block with traffic, and a harder Syndicate racer. */
function ridgeCircuitRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_RIDGE_CIRCUIT,
    id: 'career-ridge-race',
    name: 'Ridge Circuit',
    summary: 'Two laps of the hillside ridge with traffic on the road and one Syndicate racer.',
    difficulty: 3,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Syndicate Racer', typeId: 'sedan' }],
    opponentTopSpeedMps: 29,
    rewardCredits: 350,
    marker: routeMarker(LAYOUT.LAYOUT_RIDGE_CIRCUIT),
    trafficOnRoute: true,
  };
}

/** Division 3 (Highway Collective): a highway sprint across the loop seam, with traffic. */
function highwayRunRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_HIGHWAY_RUN,
    id: 'career-highway-run-race',
    name: 'Highway Run',
    summary: 'One run east along the Highway Collective road, through the toll gate and across the loop seam, with traffic on the road.',
    difficulty: 3,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Crew Courier', typeId: 'sedan' }],
    // Pace is capped at 30 m/s: the grid multiplier (2.5) and the place factor (up to 1.08) keep the fastest car at or
    // under the 300 km/h envelope (83.33 m/s).
    opponentTopSpeedMps: 30,
    rewardCredits: 400,
    marker: routeMarker(LAYOUT.LAYOUT_HIGHWAY_RUN),
    trafficOnRoute: true,
  };
}

/** Division 3: a timed dash up the highway column, with one checkpoint and traffic on the road. */
function columnDashRace(): RaceEventDefinition {
  return {
    ...LAYOUT.LAYOUT_COLUMN_DASH,
    id: 'career-column-race',
    name: 'Column Four Dash',
    summary: 'Up the highway column with one checkpoint, inside 392 seconds, with traffic on the road.',
    difficulty: 3,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: 'Crew Runner', typeId: 'compact' }],
    opponentTopSpeedMps: 29,
    // 14.2 m/s over the 5.57 km route.
    timeLimitSeconds: 392,
    rewardCredits: 450,
    marker: routeMarker(LAYOUT.LAYOUT_COLUMN_DASH),
    trafficOnRoute: true,
  };
}

/**
 * A race built from a route layout and its own tuning. Used for the races added in the 7-races-per-division build. Each
 * has its own marker (routeMarker), so no two career or free-roam events share a beacon.
 */
interface RaceSpec {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly layout: RouteLayout;
  readonly difficulty: 1 | 2 | 3;
  readonly opponentName: string;
  readonly opponentType: TrafficTypeId;
  readonly opponentTopSpeedMps: number;
  readonly rewardCredits: number;
  readonly trafficOnRoute?: boolean;
  readonly timeLimitSeconds?: number;
}

function raceFrom(spec: RaceSpec): RaceEventDefinition {
  return {
    ...spec.layout,
    id: spec.id,
    name: spec.name,
    summary: spec.summary,
    difficulty: spec.difficulty,
    opponentCount: RACE_MIN_OPPONENTS,
    opponents: [{ name: spec.opponentName, typeId: spec.opponentType }],
    opponentTopSpeedMps: spec.opponentTopSpeedMps,
    rewardCredits: spec.rewardCredits,
    marker: routeMarker(spec.layout),
    ...(spec.timeLimitSeconds !== undefined ? { timeLimitSeconds: spec.timeLimitSeconds } : {}),
    ...(spec.trafficOnRoute ? { trafficOnRoute: true } : {}),
  };
}

/** Division 1: the new seventh race, a harbour run. */
const QUAY_RUN: RaceSpec = {
  id: 'career-quay-race',
  name: 'Quay Run',
  summary: 'One run along the harbour quay, from the west edge to the east side, with one racer.',
  layout: LAYOUT.LAYOUT_QUAY_RUN,
  difficulty: 1,
  opponentName: 'Quay Racer',
  opponentType: 'compact',
  opponentTopSpeedMps: 23,
  rewardCredits: 200,
};

/** Division 3 (Highway Collective): the five races added in this build. Countryside, with traffic where noted. */
const OVERPASS_RUN: RaceSpec = {
  id: 'career-overpass-race',
  name: 'Overpass Run',
  summary: 'Two checkpoints on the highway overpasses, then the finish, with traffic on the road.',
  layout: LAYOUT.LAYOUT_OVERPASS_RUN,
  difficulty: 3,
  opponentName: 'Overpass Courier',
  opponentType: 'sedan',
  opponentTopSpeedMps: 28,
  rewardCredits: 350,
  trafficOnRoute: true,
};
const POND_LAPS: RaceSpec = {
  id: 'career-pond-race',
  name: 'Pond Laps',
  summary: 'Two laps around the country pond, with one racer.',
  layout: LAYOUT.LAYOUT_POND_LAPS,
  difficulty: 2,
  opponentName: 'Pond Racer',
  opponentType: 'sedan',
  opponentTopSpeedMps: 26,
  rewardCredits: 350,
};
const BARN_RUN: RaceSpec = {
  id: 'career-barn-race',
  name: 'Barn Run',
  summary: 'Two checkpoints past the barns and hay fields, with one racer.',
  layout: LAYOUT.LAYOUT_BARN_RUN,
  difficulty: 2,
  opponentName: 'Barn Racer',
  opponentType: 'compact',
  opponentTopSpeedMps: 25,
  rewardCredits: 300,
};
const LONG_HAUL: RaceSpec = {
  id: 'career-long-haul-race',
  name: 'Long Haul',
  summary: 'One long run across the countryside, with traffic on the road.',
  layout: LAYOUT.LAYOUT_LONG_HAUL,
  difficulty: 3,
  opponentName: 'Haul Racer',
  opponentType: 'sedan',
  opponentTopSpeedMps: 29,
  rewardCredits: 400,
  trafficOnRoute: true,
};
const SERVICE_ROAD_RUN: RaceSpec = {
  id: 'career-service-race',
  name: 'Service Road Run',
  summary: 'One run beside the highway on the service road, with traffic on the road.',
  layout: LAYOUT.LAYOUT_SERVICE_ROAD,
  difficulty: 3,
  opponentName: 'Service Racer',
  opponentType: 'compact',
  opponentTopSpeedMps: 28,
  rewardCredits: 400,
  trafficOnRoute: true,
};

/**
 * Open races: playable at any time, credits only (see CareerEventDefinition.anytime). Each is in its division's
 * openEventIds. They use the city's other streets, so no open race shares a street with a career race.
 */
const OPEN_RACES: readonly RaceSpec[] = [
  {
    id: 'open-market-race',
    name: 'Market Street Run',
    summary: 'One run along Market Street, with one racer.',
    layout: LAYOUT.LAYOUT_OPEN_MARKET,
    difficulty: 1,
    opponentName: 'Market Racer',
    opponentType: 'compact',
    opponentTopSpeedMps: 22,
    rewardCredits: 250,
  },
  {
    id: 'open-westgate-race',
    name: 'Westgate Laps',
    summary: 'Two laps of the Westgate blocks, with one racer.',
    layout: LAYOUT.LAYOUT_OPEN_WESTGATE,
    difficulty: 1,
    opponentName: 'Westgate Racer',
    opponentType: 'sedan',
    opponentTopSpeedMps: 22,
    rewardCredits: 300,
  },
  {
    id: 'open-downtown-race',
    name: 'Downtown Dash',
    summary: 'One run through downtown, with one racer.',
    layout: LAYOUT.LAYOUT_OPEN_DOWNTOWN,
    difficulty: 2,
    opponentName: 'Downtown Racer',
    opponentType: 'sedan',
    opponentTopSpeedMps: 25,
    rewardCredits: 300,
  },
  {
    id: 'open-hill-race',
    name: 'Hillside Climb',
    summary: 'One run up the hillside road, with traffic on the road.',
    layout: LAYOUT.LAYOUT_OPEN_HILL,
    difficulty: 3,
    opponentName: 'Hill Racer',
    opponentType: 'sedan',
    opponentTopSpeedMps: 28,
    rewardCredits: 400,
    trafficOnRoute: true,
  },
  {
    id: 'open-syndicate-race',
    name: 'Syndicate Laps',
    summary: 'Two laps of the Syndicate blocks, with traffic on the road.',
    layout: LAYOUT.LAYOUT_OPEN_SYNDICATE,
    difficulty: 3,
    opponentName: 'Syndicate Racer',
    opponentType: 'sedan',
    opponentTopSpeedMps: 28,
    rewardCredits: 400,
    trafficOnRoute: true,
  },
  {
    id: 'open-ridge-dash-race',
    name: 'Ridge Dash',
    summary: 'One run along the ridge road, with traffic on the road.',
    layout: LAYOUT.LAYOUT_OPEN_RIDGE_DASH,
    difficulty: 3,
    opponentName: 'Ridge Racer',
    opponentType: 'compact',
    opponentTopSpeedMps: 28,
    rewardCredits: 400,
    trafficOnRoute: true,
  },
  {
    id: 'open-farm-race',
    name: 'Farm Road Run',
    summary: 'One run along the farm roads, with one racer.',
    layout: LAYOUT.LAYOUT_OPEN_FARM,
    difficulty: 1,
    opponentName: 'Farm Racer',
    opponentType: 'compact',
    opponentTopSpeedMps: 22,
    rewardCredits: 250,
  },
  {
    id: 'open-country-lap-race',
    name: 'Country Laps',
    summary: 'Two laps of the country loop, with one racer.',
    layout: LAYOUT.LAYOUT_OPEN_COUNTRY_LAPS,
    difficulty: 2,
    opponentName: 'Country Racer',
    opponentType: 'sedan',
    opponentTopSpeedMps: 25,
    rewardCredits: 300,
  },
  {
    id: 'open-long-road-race',
    name: 'Long Road',
    summary: 'One long run across the countryside, with one racer.',
    layout: LAYOUT.LAYOUT_OPEN_LONG_ROAD,
    difficulty: 2,
    opponentName: 'Long Road Racer',
    opponentType: 'sedan',
    opponentTopSpeedMps: 26,
    rewardCredits: 350,
  },
];

/** Every career race, in catalogue order. The race controller builds these alongside the free-roam events. */
export const CAREER_RACE_EVENTS: readonly RaceEventDefinition[] = [
  warmupRace(),
  blockLapsRace(),
  checkpointRace(),
  clockRace(),
  raceFrom(QUAY_RUN),
  warehouseRace(),
  seamRace(),
  tightCornersRace(),
  ridgeCircuitRace(),
  highwayRunRace(),
  columnDashRace(),
  raceFrom(OVERPASS_RUN),
  raceFrom(POND_LAPS),
  raceFrom(BARN_RUN),
  raceFrom(LONG_HAUL),
  raceFrom(SERVICE_ROAD_RUN),
  ...RIVALS.map((rival) => rivalRace(rival.id)),
  ...OPEN_RACES.map(raceFrom),
];

/** Race event ids that belong to the career. Free-roam events are not in this set. */
export const CAREER_RACE_IDS: ReadonlySet<string> = new Set(CAREER_RACE_EVENTS.map((event) => event.id));
