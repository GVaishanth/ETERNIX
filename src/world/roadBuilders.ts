import { forwardFromYaw } from '../core/coordinates';
import type { Vec3 } from '../core/types';
import {
  HIGHWAY_BOUNDARY_HALF_WIDTH_METERS,
  HIGHWAY_LANE_COUNT,
  ROAD_NETWORK_CONFIG,
  NETWORK_BOUNDARY_HALF_WIDTH_METERS,
  NETWORK_LANE_COUNT,
} from '../config/roadConfig';
import { arcCenterline, straightCenterline, type Pose } from './roadGeometry';
import type { BoundaryKind, CenterlineSample, RoadPort, RoadSegment, RoadType, SurfaceType } from './roadTypes';

/*
 * Modular road segment builders. Each function returns a complete RoadSegment with explicit ports, so a network is
 * composed by naming ports, never by placing meshes by eye. Pure: no Three.js.
 */

/** Cross-section shared by every segment of a network. */
export interface RoadProfile {
  laneCount: number;
  laneWidthMeters: number;
  shoulderWidthMeters: number;
  roadWidthMeters: number;
  boundaryHalfWidthMeters: number;
  maxSampleSpacingMeters: number;
}

export const NETWORK_PROFILE: RoadProfile = {
  laneCount: NETWORK_LANE_COUNT,
  laneWidthMeters: ROAD_NETWORK_CONFIG.laneWidthMeters,
  shoulderWidthMeters: ROAD_NETWORK_CONFIG.shoulderWidthMeters,
  roadWidthMeters: NETWORK_LANE_COUNT * ROAD_NETWORK_CONFIG.laneWidthMeters,
  boundaryHalfWidthMeters: NETWORK_BOUNDARY_HALF_WIDTH_METERS,
  maxSampleSpacingMeters: ROAD_NETWORK_CONFIG.maxSampleSpacingMeters,
};

/** The highway: three lanes each way, the same lane width and shoulder as the network. */
export const HIGHWAY_PROFILE: RoadProfile = {
  laneCount: HIGHWAY_LANE_COUNT,
  laneWidthMeters: ROAD_NETWORK_CONFIG.laneWidthMeters,
  shoulderWidthMeters: ROAD_NETWORK_CONFIG.shoulderWidthMeters,
  roadWidthMeters: HIGHWAY_LANE_COUNT * ROAD_NETWORK_CONFIG.laneWidthMeters,
  boundaryHalfWidthMeters: HIGHWAY_BOUNDARY_HALF_WIDTH_METERS,
  maxSampleSpacingMeters: ROAD_NETWORK_CONFIG.maxSampleSpacingMeters,
};

export interface StraightOptions {
  id: string;
  roadType: RoadType;
  start: Pose;
  /** Height at the far end, metres. The road rises or falls evenly from start.position.y. Default: level. */
  endHeightMeters?: number;
  /**
   * Height along the street, metres, at distance s from the start. When set it replaces the straight rise from start to end.
   * It must give the start's height at s = 0.
   */
  heightAlong?: (distanceMeters: number) => number;
  lengthMeters: number;
  speedLimitMps: number;
  startTerminal?: boolean;
  endTerminal?: boolean;
  profile?: RoadProfile;
  /** Road surface. Default: asphalt. */
  surface?: SurfaceType;
}

export interface ArcOptions {
  id: string;
  roadType: RoadType;
  start: Pose;
  radiusMeters: number;
  /** Signed sweep: positive right, negative left. */
  turnRadians: number;
  speedLimitMps: number;
  profile?: RoadProfile;
}

export type JunctionArm = 'north' | 'east' | 'south' | 'west';
export const ALL_JUNCTION_ARMS: readonly JunctionArm[] = ['north', 'east', 'south', 'west'];

export interface JunctionOptions {
  id: string;
  centre: Vec3;
  /** The pad's profile. Its boundary half-width sets the pad size and where every arm's port sits. */
  profile?: RoadProfile;
  /**
   * The profile of the road on each arm. A port's width is its road's width, so a highway arm and a city arm can share a pad.
   * Default: every arm has the pad's profile.
   */
  armProfiles?: Partial<Record<JunctionArm, RoadProfile>>;
  /** Arms that connect to a road. Defaults to all four. Missing sides become barriers (see roadMeshData). */
  arms?: readonly JunctionArm[];
}

function headingOfEndPoint(centerlineHeadings: number[]): number {
  return centerlineHeadings[centerlineHeadings.length - 1] ?? 0;
}

function sharedFields(profile: RoadProfile, boundary: BoundaryKind) {
  return {
    laneCount: profile.laneCount,
    laneWidthMeters: profile.laneWidthMeters,
    roadWidthMeters: profile.roadWidthMeters,
    shoulderWidthMeters: profile.shoulderWidthMeters,
    boundaryHalfWidthMeters: profile.boundaryHalfWidthMeters,
    elevationMeters: 0,
    surface: 'asphalt' as const,
    drivingDirection: 'twoWay' as const,
    leftBoundary: boundary,
    rightBoundary: boundary,
  };
}

/** The same centreline with its height rising evenly from y0 at s = 0 to y1 at the far end. */
function riseAlong(line: CenterlineSample, y0: number, y1: number): CenterlineSample {
  const total = line.s[line.s.length - 1] ?? 0;
  return {
    ...line,
    points: line.points.map((point, k) => ({ ...point, y: total > 0 ? y0 + ((y1 - y0) * (line.s[k] ?? 0)) / total : y0 })),
  };
}

export function buildStraight(options: StraightOptions): RoadSegment {
  const profile = options.profile ?? NETWORK_PROFILE;
  const y0 = options.start.position.y;
  const y1 = options.heightAlong ? options.heightAlong(options.lengthMeters) : (options.endHeightMeters ?? y0);
  const flat = straightCenterline(options.start, options.lengthMeters, profile.maxSampleSpacingMeters);
  const centerline = options.heightAlong
    ? { ...flat, points: flat.points.map((point, k) => ({ ...point, y: options.heightAlong?.(flat.s[k] ?? 0) ?? point.y })) }
    : riseAlong(flat, y0, y1);
  const last = centerline.points[centerline.points.length - 1];
  const endHeading = headingOfEndPoint(centerline.headings);
  const forward = forwardFromYaw(options.start.heading);
  const back = { x: -forward.x, y: 0, z: -forward.z };
  const endForward = forwardFromYaw(endHeading);

  const ports: RoadPort[] = [
    {
      id: 'start',
      position: { ...options.start.position },
      outward: back,
      widthMeters: profile.roadWidthMeters,
      elevationMeters: y0,
      terminal: options.startTerminal === true,
    },
    {
      id: 'end',
      position: { x: last?.x ?? 0, y: y1, z: last?.z ?? 0 },
      outward: endForward,
      widthMeters: profile.roadWidthMeters,
      elevationMeters: y1,
      terminal: options.endTerminal === true,
    },
  ];

  return {
    id: options.id,
    kind: 'straight',
    roadType: options.roadType,
    ports,
    centerline,
    lengthMeters: options.lengthMeters,
    curvatureRadiusMeters: null,
    arc: null,
    junction: null,
    speedLimitMps: options.speedLimitMps,
    ...sharedFields(profile, 'guardrail'),
    surface: options.surface ?? 'asphalt',
    // The segment is at its start port's height, as the validator requires.
    elevationMeters: y0,
  };
}

export function buildArc(options: ArcOptions): RoadSegment {
  const profile = options.profile ?? NETWORK_PROFILE;
  if (!(options.radiusMeters > profile.boundaryHalfWidthMeters)) {
    throw new Error(
      `Arc ${options.id}: radius ${options.radiusMeters} m must exceed the boundary half-width ${profile.boundaryHalfWidthMeters} m, or the surface folds over itself.`,
    );
  }
  if (options.turnRadians === 0) throw new Error(`Arc ${options.id}: turn must be non-zero.`);

  const { centerline, centre } = arcCenterline(options.start, options.radiusMeters, options.turnRadians, profile.maxSampleSpacingMeters);
  const last = centerline.points[centerline.points.length - 1];
  const endHeading = headingOfEndPoint(centerline.headings);
  const forward = forwardFromYaw(options.start.heading);
  const endForward = forwardFromYaw(endHeading);

  const ports: RoadPort[] = [
    {
      id: 'start',
      position: { ...options.start.position },
      outward: { x: -forward.x, y: 0, z: -forward.z },
      widthMeters: profile.roadWidthMeters,
      elevationMeters: 0,
      terminal: false,
    },
    {
      id: 'end',
      position: { x: last?.x ?? 0, y: 0, z: last?.z ?? 0 },
      outward: endForward,
      widthMeters: profile.roadWidthMeters,
      elevationMeters: 0,
      terminal: false,
    },
  ];

  return {
    id: options.id,
    kind: 'arc',
    roadType: options.roadType,
    ports,
    centerline,
    lengthMeters: Math.abs(options.turnRadians) * options.radiusMeters,
    curvatureRadiusMeters: options.radiusMeters,
    arc: { centre, radiusMeters: options.radiusMeters, turnRadians: options.turnRadians },
    junction: null,
    speedLimitMps: options.speedLimitMps,
    ...sharedFields(profile, 'guardrail'),
  };
}

/**
 * A square four-way junction. Its footprint extends to the outer shoulder edge, so each arm's shoulder ends exactly at
 * the footprint boundary. The footprint has no walls: every side is an open mouth onto an arm.
 */
export function buildJunction(options: JunctionOptions): RoadSegment {
  const profile = options.profile ?? NETWORK_PROFILE;
  const h = profile.boundaryHalfWidthMeters;
  const c = options.centre;
  const arms = new Set<JunctionArm>(options.arms ?? ALL_JUNCTION_ARMS);
  // A junction pad is flat at the centre's height. Every arm meets it at that height.
  const y = c.y;
  const armWidth = (arm: JunctionArm): number => (options.armProfiles?.[arm] ?? profile).roadWidthMeters;
  const allPorts: RoadPort[] = [
    { id: 'north', position: { x: c.x, y, z: c.z + h }, outward: { x: 0, y: 0, z: 1 }, widthMeters: armWidth('north'), elevationMeters: y, terminal: false },
    { id: 'east', position: { x: c.x + h, y, z: c.z }, outward: { x: 1, y: 0, z: 0 }, widthMeters: armWidth('east'), elevationMeters: y, terminal: false },
    { id: 'south', position: { x: c.x, y, z: c.z - h }, outward: { x: 0, y: 0, z: -1 }, widthMeters: armWidth('south'), elevationMeters: y, terminal: false },
    { id: 'west', position: { x: c.x - h, y, z: c.z }, outward: { x: -1, y: 0, z: 0 }, widthMeters: armWidth('west'), elevationMeters: y, terminal: false },
  ];
  const ports = allPorts.filter((port) => arms.has(port.id as JunctionArm));
  if (ports.length < 2) throw new Error(`Junction ${options.id} needs at least two arms, has ${ports.length}.`);
  return {
    id: options.id,
    kind: 'junction',
    roadType: 'junction',
    ports,
    centerline: null,
    lengthMeters: 2 * h,
    curvatureRadiusMeters: null,
    arc: null,
    junction: { centre: { x: c.x, y, z: c.z }, halfSizeMeters: h },
    speedLimitMps: 11,
    ...sharedFields(profile, 'none'),
    elevationMeters: y,
  };
}

/** Returns the port with the given id, or throws. Builders and tests use this, never a positional index. */
export function requirePort(segment: RoadSegment, portId: string): RoadPort {
  const port = segment.ports.find((candidate) => candidate.id === portId);
  if (!port) throw new Error(`Segment ${segment.id} has no port ${portId}.`);
  return port;
}

/**
 * Pose for chaining a new segment onto a port. The port's outward direction is exactly the travel heading of the
 * segment that starts there, so the heading is atan2(x, z) of that vector (yaw 0 faces +Z).
 */
export function portPose(segment: RoadSegment, portId: string): Pose {
  const port = requirePort(segment, portId);
  return {
    position: { ...port.position },
    heading: Math.atan2(port.outward.x, port.outward.z),
  };
}
