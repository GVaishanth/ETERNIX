import { laneSample, type LaneGraph, type LanePath } from './laneGraph';
import { NETWORK_ROAD_HALF_WIDTH_METERS } from '../config/roadConfig';
import { baseOf } from '../navigation/navigationPath';
import { wrapDelta } from '../world/wrap/worldWrap';

/*
 * Traffic signals at the main junctions (pure: no React and no three.js).
 *
 * A main junction is a four-way grid junction, named J-i-j in the city network. Its signal cycles the two axes: the
 * north-south pair goes green, then yellow, then the east-west pair goes green, then yellow. A car that enters the
 * junction box from an axis that is red has run the light. Entering on yellow is allowed.
 *
 * The junction box is the bounding box of its connector lanes, in the base domain. Each junction is staggered by its
 * index so the signals do not change together.
 */

export type SignalAxis = 'NS' | 'EW';
export type SignalLight = 'green' | 'yellow' | 'red';

/** Seconds of green and yellow for each axis, and the full cycle. */
export const SIGNAL_GREEN_SECONDS = 13;
export const SIGNAL_YELLOW_SECONDS = 3;
export const SIGNAL_CYCLE_SECONDS = 2 * (SIGNAL_GREEN_SECONDS + SIGNAL_YELLOW_SECONDS);
/** Seconds between neighbouring junctions' cycles. */
export const SIGNAL_STAGGER_SECONDS = 5;

export interface SignalJunction {
  id: string;
  centre: { x: number; z: number };
  /** The junction box, in the base domain. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Index used to stagger the cycle. */
  index: number;
  /** Height of the junction, metres (the mean of its connector points). */
  y: number;
}

export interface SignalViolation {
  junctionId: string;
  axis: SignalAxis;
}

const MAIN_JUNCTION_ID = /^J-(\d+)-(\d+)$/;
/**
 * Only the main junctions have signals: the grid junctions whose node indices are both multiples of this. The city has a
 * junction at every node, so taking every node would signal almost every crossing.
 */
export const SIGNAL_MAIN_NODE_SPACING = 4;

/** The node indices (i, j) of a grid junction id, or null when the id is not a grid junction. */
export function gridNodeOf(id: string): { i: number; j: number } | null {
  const m = MAIN_JUNCTION_ID.exec(id);
  if (!m) return null;
  return { i: Number(m[1]), j: Number(m[2]) };
}

/** True for a main junction: a grid junction on the main spacing. */
export function isMainJunctionId(id: string): boolean {
  const node = gridNodeOf(id);
  return node !== null && node.i % SIGNAL_MAIN_NODE_SPACING === 0 && node.j % SIGNAL_MAIN_NODE_SPACING === 0;
}

/** The main junctions of a lane graph, in id order. Connector lanes of each junction give its box. */
export function buildSignalJunctions(graph: LaneGraph): SignalJunction[] {
  const boxes = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number; arms: Set<string>; sumY: number; count: number }>();
  for (const lane of graph.lanes) {
    if (lane.kind !== 'connector' || !isMainJunctionId(lane.ownerId)) continue;
    let box = boxes.get(lane.ownerId);
    if (!box) {
      box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, arms: new Set(), sumY: 0, count: 0 };
      boxes.set(lane.ownerId, box);
    }
    for (const point of lane.points) {
      box.minX = Math.min(box.minX, point.x);
      box.maxX = Math.max(box.maxX, point.x);
      box.minZ = Math.min(box.minZ, point.z);
      box.maxZ = Math.max(box.maxZ, point.z);
      box.sumY += point.y;
      box.count += 1;
    }
    box.arms.add(lane.entryKey);
  }
  const ids = [...boxes.keys()].sort();
  const junctions: SignalJunction[] = [];
  for (const id of ids) {
    const box = boxes.get(id);
    // Only four-way junctions have signals. A three-way junction (a service road) does not.
    if (!box || box.arms.size < 4) continue;
    junctions.push({
      id,
      centre: { x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2 },
      minX: box.minX,
      maxX: box.maxX,
      minZ: box.minZ,
      maxZ: box.maxZ,
      index: junctions.length,
      y: box.count > 0 ? box.sumY / box.count : 0,
    });
  }
  return junctions;
}

/** The light an axis shows at a time, for one junction. Pure: the same time gives the same light. */
export function signalLightFor(junction: SignalJunction, axis: SignalAxis, nowSeconds: number): SignalLight {
  const t = (((nowSeconds - junction.index * SIGNAL_STAGGER_SECONDS) % SIGNAL_CYCLE_SECONDS) + SIGNAL_CYCLE_SECONDS) % SIGNAL_CYCLE_SECONDS;
  const half = SIGNAL_GREEN_SECONDS + SIGNAL_YELLOW_SECONDS;
  // The NS axis runs first, then EW. Within an axis's half: green, then yellow, then the other axis's half.
  const first = axis === 'NS';
  const inFirst = t < half;
  if (inFirst === first) {
    const local = inFirst ? t : t - half;
    return local < SIGNAL_GREEN_SECONDS ? 'green' : 'yellow';
  }
  return 'red';
}

/** The axis a movement enters a junction box on: a car moving mainly along x comes in from the east or west (EW). */
export function entryAxis(dx: number, dz: number): SignalAxis {
  return Math.abs(dx) >= Math.abs(dz) ? 'EW' : 'NS';
}

function insideBox(j: SignalJunction, x: number, z: number): boolean {
  return x >= j.minX && x <= j.maxX && z >= j.minZ && z <= j.maxZ;
}

/**
 * The red-light violations in one fixed step of a car: a car whose previous point was outside a junction box and whose
 * new point is inside it, on an axis that is red. Yellow is allowed. Returns one violation per junction it enters.
 */
export function redLightViolations(
  junctions: readonly SignalJunction[],
  prevX: number,
  prevZ: number,
  nextX: number,
  nextZ: number,
  nowSeconds: number,
): SignalViolation[] {
  const out: SignalViolation[] = [];
  for (const j of junctions) {
    if (insideBox(j, prevX, prevZ) || !insideBox(j, nextX, nextZ)) continue;
    const axis = entryAxis(nextX - prevX, nextZ - prevZ);
    if (signalLightFor(j, axis, nowSeconds) === 'red') out.push({ junctionId: j.id, axis });
  }
  return out;
}

/** The lanes a junction's signal governs, for the render and the DEV read-out. */
export function approachLanes(graph: LaneGraph, junction: SignalJunction): LanePath[] {
  return graph.lanes.filter((lane) => lane.kind === 'segment' && lane.successorIds.some((id) => graph.byId.get(id)?.ownerId === junction.id));
}

/** Where a junction's parked police car stands: a corner of the box, off the lanes. Base domain. */
export function parkedWitnessAt(j: SignalJunction): { x: number; z: number; y: number } {
  return { x: j.maxX + PARKED_WITNESS_OUTSET_METERS, z: j.maxZ + PARKED_WITNESS_OUTSET_METERS, y: j.y };
}

/** How far outside the junction box the parked police car stands, metres. */
export const PARKED_WITNESS_OUTSET_METERS = 6;
/** A tracked car that moves farther than this in one step is treated as a new car, not a crossing. Metres. */
const TRACKED_MAX_STEP_METERS = 20;
/** How far a parked police car can see a violation, metres. */
export const SIGNAL_SIGHT_METERS = 45;

export interface SignalStepResult {
  violations: SignalViolation[];
  /** True when a parked police car saw one of the violations. */
  witnessed: boolean;
  /** True when a parked police car can see the car now (whether or not there was a violation). */
  inView: boolean;
}

/**
 * The signals of a world, stepped by the simulation. Each car step, a red-light entry is a violation. A violation is
 * witnessed when a parked police car is within sight of the car. Positions are simulation coordinates: on a loop they
 * are mapped to the base domain (the lanes' domain) first.
 */
export class SignalRuntime {
  private readonly junctions: readonly SignalJunction[];
  private readonly periodMeters: number | null;
  private violationCount = 0;
  /** Last base-domain position of each tracked car, by key. */
  private readonly tracked = new Map<string, { x: number; z: number }>();

  constructor(junctions: readonly SignalJunction[], periodMeters: number | null) {
    this.junctions = junctions;
    this.periodMeters = periodMeters;
  }

  /** Every parked police car (one per junction). */
  get witnesses(): Array<{ x: number; z: number; y: number; junctionId: string }> {
    return this.junctions.map((j) => ({ ...parkedWitnessAt(j), junctionId: j.id }));
  }

  /** The light an axis shows at a junction at a time, or null when the junction is not signalled. */
  lightOf(junctionId: string, axis: SignalAxis, nowSeconds: number): SignalLight | null {
    const j = this.junctions.find((candidate) => candidate.id === junctionId);
    return j ? signalLightFor(j, axis, nowSeconds) : null;
  }

  /** Red-light violations counted so far. */
  get violations(): number {
    return this.violationCount;
  }

  step(prevX: number, prevZ: number, nextX: number, nextZ: number, nowSeconds: number): SignalStepResult {
    const period = this.periodMeters;
    return this.judge(baseOf(prevX, period), baseOf(prevZ, period), baseOf(nextX, period), baseOf(nextZ, period), nowSeconds);
  }

  /**
   * One step of another car (an AI car), keyed so its last position is remembered between steps. The first step of a car,
   * or a step that jumps far (a recycled vehicle), only records the position: it is not a crossing.
   */
  stepTracked(key: string, x: number, z: number, nowSeconds: number): SignalStepResult {
    const period = this.periodMeters;
    const bx = baseOf(x, period);
    const bz = baseOf(z, period);
    const prev = this.tracked.get(key);
    this.tracked.set(key, { x: bx, z: bz });
    if (!prev || Math.hypot(bx - prev.x, bz - prev.z) > TRACKED_MAX_STEP_METERS) {
      return { violations: [], witnessed: false, inView: this.seenBy(bx, bz) };
    }
    return this.judge(prev.x, prev.z, bx, bz, nowSeconds);
  }

  /** Forgets a tracked car (it left the world, or was recycled). */
  forget(key: string): void {
    this.tracked.delete(key);
  }

  /** True when a parked police car can see the base-domain point. */
  private seenBy(bx: number, bz: number): boolean {
    const period = this.periodMeters;
    for (const w of this.witnesses) {
      const dx = period === null ? bx - w.x : wrapDelta(w.x, bx, period);
      const dz = period === null ? bz - w.z : wrapDelta(w.z, bz, period);
      if (Math.hypot(dx, dz) <= SIGNAL_SIGHT_METERS) return true;
    }
    return false;
  }

  /** Judges one step in the base domain: red-light entries, witnessed or not, and whether a parked car sees the point. */
  private judge(bPrevX: number, bPrevZ: number, bNextX: number, bNextZ: number, nowSeconds: number): SignalStepResult {
    const period = this.periodMeters;
    const violations = redLightViolations(this.junctions, bPrevX, bPrevZ, bNextX, bNextZ, nowSeconds);
    if (violations.length > 0) this.violationCount += violations.length;
    // A parked car sees the car when it is within sight. The same check decides whether a violation was witnessed.
    let inView = false;
    for (const w of this.witnesses) {
      const dx = period === null ? bNextX - w.x : wrapDelta(w.x, bNextX, period);
      const dz = period === null ? bNextZ - w.z : wrapDelta(w.z, bNextZ, period);
      if (Math.hypot(dx, dz) <= SIGNAL_SIGHT_METERS) {
        inView = true;
        break;
      }
    }
    return { violations, witnessed: violations.length > 0 && inView, inView };
  }
}

/** A lane that enters a signalled junction: the junction and the axis its traffic enters on. */
export interface SignalApproach {
  junctionId: string;
  axis: SignalAxis;
}

/** The approach lanes of the signalled junctions, by lane id. A segment lane whose successor is a connector of one. */
export function signalApproaches(graph: LaneGraph, junctions: readonly SignalJunction[]): Map<string, SignalApproach> {
  const ids = new Set(junctions.map((j) => j.id));
  const out = new Map<string, SignalApproach>();
  for (const lane of graph.lanes) {
    if (lane.kind !== 'segment' || lane.points.length < 2) continue;
    const junctionId = lane.successorIds
      .map((id) => graph.byId.get(id))
      .find((next) => next !== undefined && next.kind === 'connector' && ids.has(next.ownerId))?.ownerId;
    if (junctionId === undefined) continue;
    const first = lane.points[0];
    const last = lane.points[lane.points.length - 1];
    if (!first || !last) continue;
    out.set(lane.id, { junctionId, axis: entryAxis(last.x - first.x, last.z - first.z) });
  }
  return out;
}

/** The signals a traffic system reads: its junctions (by id) and the approach lanes. */
export interface SignalSource {
  junctions: ReadonlyMap<string, SignalJunction>;
  approaches: ReadonlyMap<string, SignalApproach>;
}

/*
 * Police platform and zebra crossings (pure). Each signalled junction has a concrete platform beside its corner, where
 * the parked police car stands. A witnessed red-light offence rolls the chase unit out of that platform, onto the
 * outbound lane nearest it. Each arm has a zebra crossing just outside the junction pad, across the road.
 */

/** Half the side of a platform, metres. The car stands on it. */
export const PLATFORM_HALF_METERS = 3;
/** Height of a platform above the junction, metres. */
export const PLATFORM_HEIGHT_METERS = 0.14;
/** Zebra: the near edge sits this far beyond the junction box, metres (the box is the pad's edge). */
export const ZEBRA_GAP_METERS = 0.2;
/** Zebra: the depth of the crossing along the traffic, metres. */
export const ZEBRA_DEPTH_METERS = 3;
/** Zebra: one bar's width across the road, and the pitch between bar centres, metres. */
export const ZEBRA_BAR_WIDTH_METERS = 0.5;
export const ZEBRA_PITCH_METERS = 1;

/** One bar of a zebra crossing: its centre and size in the base domain, metres. */
export interface ZebraBar {
  x: number;
  z: number;
  sizeX: number;
  sizeZ: number;
}

/** The zebra bars across each of a junction's four arms. Bars run along the traffic, side by side across the road. */
export function zebraBarsFor(j: SignalJunction): ZebraBar[] {
  const near = (j.maxX - j.minX) / 2 + ZEBRA_GAP_METERS;
  const far = near + ZEBRA_DEPTH_METERS;
  const half = NETWORK_ROAD_HALF_WIDTH_METERS;
  const count = Math.floor((2 * half) / ZEBRA_PITCH_METERS);
  const bars: ZebraBar[] = [];
  const mid = (near + far) / 2;
  for (const sign of [1, -1]) {
    // North and south arms: the crossing is along z, and the bars spread across x.
    for (let k = 0; k < count; k += 1) {
      const across = -half + ZEBRA_PITCH_METERS / 2 + k * ZEBRA_PITCH_METERS;
      bars.push({ x: j.centre.x + across, z: j.centre.z + sign * mid, sizeX: ZEBRA_BAR_WIDTH_METERS, sizeZ: ZEBRA_DEPTH_METERS });
    }
    // East and west arms: the same, with x and z swapped.
    for (let k = 0; k < count; k += 1) {
      const across = -half + ZEBRA_PITCH_METERS / 2 + k * ZEBRA_PITCH_METERS;
      bars.push({ x: j.centre.x + sign * mid, z: j.centre.z + across, sizeX: ZEBRA_DEPTH_METERS, sizeZ: ZEBRA_BAR_WIDTH_METERS });
    }
  }
  return bars;
}

/** The platform's centre for a junction (the parked police car's place), base domain. */
export function platformCentreOf(j: SignalJunction): { x: number; z: number; y: number } {
  return parkedWitnessAt(j);
}

export interface RolloutSpawn {
  laneId: string;
  s: number;
  x: number;
  z: number;
  yaw: number;
}

/**
 * Where a chase unit rolls out from a junction's platform: the start of the outbound segment lane nearest the platform.
 * An outbound lane starts at the junction pad (its first point is within the pad's reach of the centre). Null when the
 * junction has no outbound lane.
 */
export function rolloutSpawnFor(graph: LaneGraph, j: SignalJunction): RolloutSpawn | null {
  const reach = (j.maxX - j.minX) / 2 + ZEBRA_GAP_METERS + 3;
  const platform = platformCentreOf(j);
  let best: RolloutSpawn | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const lane of graph.lanes) {
    if (lane.kind !== 'segment' || lane.points.length === 0) continue;
    const first = lane.points[0]!;
    if (Math.hypot(first.x - j.centre.x, first.z - j.centre.z) > reach) continue;
    const d = Math.hypot(first.x - platform.x, first.z - platform.z);
    if (d >= bestDistance) continue;
    const pose = laneSample(lane, 0);
    bestDistance = d;
    best = { laneId: lane.id, s: 0, x: pose.x, z: pose.z, yaw: pose.heading };
  }
  return best;
}

