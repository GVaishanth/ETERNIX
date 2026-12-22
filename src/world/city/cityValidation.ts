import { buildLaneGraph, type LanePath } from '../../traffic/laneGraph';
import { buildRoadBoundary } from '../../simulation/roadBoundary';
import { HIGHWAY_PROFILE, NETWORK_PROFILE } from '../roadBuilders';
import type { RoadNetwork, RoadSegment } from '../roadTypes';
import { MAX_SAMPLE_HEADING_STEP_RAD } from '../roadValidation';
import { wrapDelta } from '../wrap/worldWrap';

/*
 * City-specific validation (Part 5). Complements validateRoadNetwork (connections and ports) with the rules the city
 * needs. Every issue names the segment ids involved, so nothing is discarded silently. Pure: no Three.js.
 */

export type CityIssueCode =
  | 'duplicate-segment-id'
  | 'zero-length-segment'
  | 'invalid-width'
  | 'missing-surface'
  | 'missing-boundary'
  | 'junction-centre'
  | 'junction-arm-mismatch'
  | 'missing-connector'
  | 'invalid-lane-direction'
  | 'lane-successor-gap'
  | 'lane-heading-jump'
  | 'lane-dead-end'
  | 'sample-heading-jump'
  | 'unreachable-segment';

export interface CityValidationIssue {
  code: CityIssueCode;
  segmentIds: string[];
  message: string;
}

export interface CityValidationReport {
  valid: boolean;
  issues: CityValidationIssue[];
  segmentCount: number;
  laneCount: number;
  /** Lanes that are in the strongly connected class of their lane index. Equal to laneCount when every class is connected. */
  stronglyConnectedLaneCount: number;
  /**
   * Lanes on a dead-end spur (a farm's access road, farmLayout.ts): lanes that lead into a terminal port, and the lanes that
   * start at one. They cannot be on a loop, so the loop check skips them. laneCount = stronglyConnectedLaneCount + this.
   */
  deadEndLaneCount: number;
}

/** True when a lane's exit is a terminal port: an open dead end by design (RoadPort.terminal). */
function exitsThroughTerminal(exitKey: string, segmentById: Map<string, RoadSegment>): boolean {
  const separator = exitKey.lastIndexOf(':');
  const segment = segmentById.get(exitKey.slice(0, separator));
  const port = segment?.ports.find((candidate) => candidate.id === exitKey.slice(separator + 1));
  return port?.terminal === true;
}

/** Successor positions must agree within this distance, metres. */
export const LANE_CONTINUITY_TOLERANCE_M = 0.05;
/** Lane heading across a connection must agree within this angle, radians. */
export const LANE_HEADING_TOLERANCE_RAD = 0.05;
/** Straight and arc lengths below this are reported as zero-length, metres. */
export const MIN_SEGMENT_LENGTH_M = 1;

function shortestDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function checkSegment(segment: RoadSegment, issues: CityValidationIssue[], boundaryIds: Set<string>): void {
  const ids = [segment.id];
  if (segment.lengthMeters < MIN_SEGMENT_LENGTH_M) {
    issues.push({ code: 'zero-length-segment', segmentIds: ids, message: `${segment.id} is ${segment.lengthMeters.toFixed(2)} m long` });
  }
  // A segment has one of the network's two profiles: the city's, or the highway's (more lanes, same lane width).
  const knownProfile = [NETWORK_PROFILE, HIGHWAY_PROFILE].some(
    (profile) => profile.laneCount === segment.laneCount && Math.abs(profile.roadWidthMeters - segment.roadWidthMeters) <= 0.01,
  );
  if (!(segment.laneWidthMeters > 0) || !(segment.roadWidthMeters > 0) || Math.abs(segment.roadWidthMeters - segment.laneCount * segment.laneWidthMeters) > 0.01 || !knownProfile) {
    issues.push({ code: 'invalid-width', segmentIds: ids, message: `${segment.id} width ${segment.roadWidthMeters} m does not match ${segment.laneCount} lanes of ${segment.laneWidthMeters} m` });
  }
  if (!segment.surface) {
    issues.push({ code: 'missing-surface', segmentIds: ids, message: `${segment.id} has no surface` });
  }
  if (!boundaryIds.has(segment.id)) {
    issues.push({ code: 'missing-boundary', segmentIds: ids, message: `${segment.id} has no collision boundary shape` });
  }
  if (segment.kind === 'junction' && segment.junction) {
    const centre = segment.junction.centre;
    const half = segment.junction.halfSizeMeters;
    for (const port of segment.ports) {
      const dx = port.position.x - centre.x;
      const dz = port.position.z - centre.z;
      // A junction port sits on an axis through the centre, at the footprint half size.
      const onAxis = Math.abs(dx) < 1e-6 || Math.abs(dz) < 1e-6;
      if (!onAxis || Math.hypot(dx, dz) < 1e-6 || Math.hypot(dx, dz) > half + 1e-6) {
        issues.push({ code: 'junction-centre', segmentIds: ids, message: `${segment.id} port ${port.id} is not on an axis of the junction centre` });
      }
    }
  }
}

function checkLane(lane: LanePath, segmentById: Map<string, RoadSegment>, issues: CityValidationIssue[]): void {
  for (let k = 1; k < lane.headings.length; k += 1) {
    const prev = lane.headings[k - 1] ?? 0;
    const next = lane.headings[k] ?? 0;
    if (Math.abs(shortestDelta(prev, next)) > MAX_SAMPLE_HEADING_STEP_RAD) {
      issues.push({ code: 'sample-heading-jump', segmentIds: [lane.ownerId], message: `${lane.id} heading jumps at sample ${k}` });
      break;
    }
  }
  if (lane.kind === 'segment') {
    const segment = segmentById.get(lane.ownerId);
    if (!segment || segment.kind === 'junction') return;
    const forward = lane.direction === 'F' && lane.entryKey === `${segment.id}:start` && lane.exitKey === `${segment.id}:end`;
    const reverse = lane.direction === 'R' && lane.entryKey === `${segment.id}:end` && lane.exitKey === `${segment.id}:start`;
    if (!forward && !reverse) {
      issues.push({ code: 'invalid-lane-direction', segmentIds: [segment.id], message: `${lane.id} does not run start-to-end (F) or end-to-start (R)` });
    }
  }
}

/**
 * Lanes per direction on each road arm of a junction: the arms that carry connectors. A partner that is a dead-end spur is
 * excluded. The rule is the lane graph's (laneGraph.ts, lanesOfArm), so the expected connector count matches what it builds.
 */
function roadArmLanes(junction: RoadSegment, network: RoadNetwork): number[] {
  const segmentById = new Map(network.segments.map((segment) => [segment.id, segment] as const));
  const lanes: number[] = [];
  for (const port of junction.ports) {
    const connection = network.connections.find(
      (candidate) =>
        (candidate.a.segmentId === junction.id && candidate.a.portId === port.id) ||
        (candidate.b.segmentId === junction.id && candidate.b.portId === port.id),
    );
    if (!connection) continue;
    const partnerId = connection.a.segmentId === junction.id && connection.a.portId === port.id ? connection.b.segmentId : connection.a.segmentId;
    const partner = segmentById.get(partnerId);
    if (!partner || partner.roadType === 'spur') continue;
    lanes.push(Math.floor(partner.laneCount / 2));
  }
  return lanes;
}

/**
 * Lane-index classes. Traffic and AI keep their lane index through a junction, except at a merge or split, where the arms have
 * different lane counts (laneGraph.ts). A merge or split joins the two indices, so they form one class. Returns each
 * index's class (the smallest index joined to it).
 */
export function laneIndexClasses(lanes: readonly LanePath[]): Map<number, number> {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  for (const lane of lanes) {
    const a = find(lane.laneIndex);
    const b = find(lane.exitLaneIndex ?? lane.laneIndex);
    if (a === b) continue;
    parent.set(Math.max(a, b), Math.min(a, b));
  }
  const classes = new Map<number, number>();
  for (const lane of lanes) classes.set(lane.laneIndex, find(lane.laneIndex));
  return classes;
}

export function validateCityNetwork(network: RoadNetwork): CityValidationReport {
  const issues: CityValidationIssue[] = [];
  const seen = new Set<string>();
  const segmentById = new Map<string, RoadSegment>();
  for (const segment of network.segments) {
    if (seen.has(segment.id)) {
      issues.push({ code: 'duplicate-segment-id', segmentIds: [segment.id], message: `duplicate segment id ${segment.id}` });
    }
    seen.add(segment.id);
    segmentById.set(segment.id, segment);
  }

  // Duplicate ids make the lane graph ambiguous, so the report stops here instead of building one from bad input.
  if (issues.some((issue) => issue.code === 'duplicate-segment-id')) {
    return { valid: false, issues, segmentCount: network.segments.length, laneCount: 0, stronglyConnectedLaneCount: 0, deadEndLaneCount: 0 };
  }

  const boundary = buildRoadBoundary(network);
  const boundaryIds = new Set(boundary.shapes.map((shape) => shape.segmentId));
  for (const segment of network.segments) checkSegment(segment, issues, boundaryIds);

  // Junction arms: each junction's road ports must match the connections that name it.
  for (const segment of network.segments) {
    if (segment.kind !== 'junction') continue;
    const armCount = segment.ports.length;
    const connected = network.connections.filter((c) => c.a.segmentId === segment.id || c.b.segmentId === segment.id).length;
    if (armCount < 2 || connected !== armCount) {
      issues.push({ code: 'junction-arm-mismatch', segmentIds: [segment.id], message: `${segment.id} has ${armCount} arms but ${connected} connections` });
    }
  }

  const graph = buildLaneGraph(network);
  const laneById = graph.byId;
  for (const lane of graph.lanes) checkLane(lane, segmentById, issues);

  // Successor continuity, dead ends, and heading jumps across each connection.
  for (const lane of graph.lanes) {
    const end = lane.points[lane.points.length - 1];
    const endHeading = lane.headings[lane.headings.length - 1] ?? 0;
    if (lane.successorIds.length === 0) {
      // A lane with no successor is only acceptable when it leaves through a terminal port (a farm's access road).
      if (!exitsThroughTerminal(lane.exitKey, segmentById)) {
        issues.push({ code: 'lane-dead-end', segmentIds: [lane.ownerId], message: `${lane.id} has no successor` });
      }
      continue;
    }
    for (const successorId of lane.successorIds) {
      const successor = laneById.get(successorId);
      if (!successor || !end) {
        issues.push({ code: 'lane-successor-gap', segmentIds: [lane.ownerId], message: `${lane.id} names unknown successor ${successorId}` });
        continue;
      }
      const start = successor.points[0];
      if (!start) continue;
      const gapX = network.periodMeters !== undefined ? wrapDelta(end.x, start.x, network.periodMeters) : start.x - end.x;
      const gapZ = network.periodMeters !== undefined ? wrapDelta(end.z, start.z, network.periodMeters) : start.z - end.z;
      const laneGap = Math.hypot(gapX, gapZ);
      if (laneGap > LANE_CONTINUITY_TOLERANCE_M) {
        issues.push({ code: 'lane-successor-gap', segmentIds: [lane.ownerId], message: `${lane.id} ends ${laneGap.toFixed(3)} m from ${successorId}` });
      }
      const successorHeading = successor.headings[0] ?? 0;
      if (Math.abs(shortestDelta(endHeading, successorHeading)) > LANE_HEADING_TOLERANCE_RAD) {
        issues.push({ code: 'lane-heading-jump', segmentIds: [lane.ownerId], message: `${lane.id} heading changes abruptly into ${successorId}` });
      }
    }
  }

  // Missing connectors: every ordered pair of road arms gets max(entry lanes, exit lanes) connectors (laneGraph.ts). An arm
  // onto a dead-end spur gets no connectors, so it is not counted.
  for (const segment of network.segments) {
    if (segment.kind !== 'junction') continue;
    const arms = roadArmLanes(segment, network);
    let expected = 0;
    for (let a = 0; a < arms.length; a += 1) {
      for (let b = 0; b < arms.length; b += 1) {
        if (a !== b) expected += Math.max(arms[a] ?? 0, arms[b] ?? 0);
      }
    }
    const actual = graph.lanes.filter((lane) => lane.kind === 'connector' && lane.ownerId === segment.id).length;
    if (actual !== expected) {
      issues.push({ code: 'missing-connector', segmentIds: [segment.id], message: `${segment.id} has ${actual} connectors, expected ${expected}` });
    }
  }

  // Strong connectivity per lane index. Traffic and AI stay in their lane index through junctions (no lane changes), so
  // the graph splits into one class per index. Each class must be strongly connected: every lane reachable forward and
  // backward from the first lane of its class.
  const forward = new Map<string, string[]>();
  const backward = new Map<string, string[]>();
  for (const lane of graph.lanes) {
    forward.set(lane.id, lane.successorIds);
    for (const successorId of lane.successorIds) {
      const list = backward.get(successorId) ?? [];
      list.push(lane.id);
      backward.set(successorId, list);
    }
  }
  const reach = (start: string, edges: Map<string, string[]>): Set<string> => {
    const visited = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const id = queue.pop();
      if (id === undefined) break;
      for (const next of edges.get(id) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return visited;
  };
  // Dead-end spurs. A spur is a dead-end branch: a terminal port, the port it is wired to, and the lanes that enter or
  // leave through those ports. Spur lanes are not on any loop, so the loop check skips them. Every other lane must still be
  // strongly connected, including the rest of each junction that a spur joins.
  const spurKeys = new Set<string>();
  for (const segment of network.segments) {
    for (const port of segment.ports) {
      if (port.terminal) spurKeys.add(`${segment.id}:${port.id}`);
    }
  }
  const spurSegments = new Set(network.segments.filter((segment) => segment.ports.some((port) => port.terminal)).map((segment) => segment.id));
  for (const connection of network.connections) {
    if (!spurSegments.has(connection.a.segmentId) && !spurSegments.has(connection.b.segmentId)) continue;
    spurKeys.add(`${connection.a.segmentId}:${connection.a.portId}`);
    spurKeys.add(`${connection.b.segmentId}:${connection.b.portId}`);
  }
  const spur = new Set<string>();
  for (const lane of graph.lanes) {
    if (spurKeys.has(lane.entryKey) || spurKeys.has(lane.exitKey)) spur.add(lane.id);
  }

  const classOf = laneIndexClasses(graph.lanes);
  const classOfLane = (lane: LanePath): number => classOf.get(lane.laneIndex) ?? lane.laneIndex;
  const firstByClass = new Map<number, string>();
  for (const lane of graph.lanes) {
    if (spur.has(lane.id)) continue;
    if (!firstByClass.has(classOfLane(lane))) firstByClass.set(classOfLane(lane), lane.id);
  }
  let stronglyConnected = 0;
  for (const [laneClass, first] of firstByClass) {
    const fwd = reach(first, forward);
    const bwd = reach(first, backward);
    for (const lane of graph.lanes) {
      if (classOfLane(lane) !== laneClass || spur.has(lane.id)) continue;
      if (fwd.has(lane.id) && bwd.has(lane.id)) stronglyConnected += 1;
      else issues.push({ code: 'unreachable-segment', segmentIds: [lane.ownerId], message: `${lane.id} is not on a strongly connected route for lane class ${laneClass}` });
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    segmentCount: network.segments.length,
    laneCount: graph.lanes.length,
    stronglyConnectedLaneCount: stronglyConnected,
    deadEndLaneCount: spur.size,
  };
}
