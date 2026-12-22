import { CITY_HIGHWAY_ROW, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeX, nodeZ, nodeHeightMeters } from './cityLayout';

/*
 * The launch lips (checkpoint 1 of the jump): two short spurs on the deck's ends, rising at the launch pitch, so a car
 * that drives off either far end leaves the road in the air. The west lip leaves the deck's west end and heads west; the
 * east lip is its mirror, leaving the deck's east end and heading east, at the east portal. Each far end is open: the road
 * boundary has a flight zone beyond it, with no height limit, so a car can pass the lip's end. Gravity and landing are
 * checkpoint 2.
 */

/** Which portal a lip launches over. */
export type LaunchLipSide = 'west' | 'east';

/** The west lip's deck node: the first deck pad (TUNNEL_FIRST_NODE + 1), one node in from the west portal. */
export const LAUNCH_LIP_NODE: number = TUNNEL_FIRST_NODE + 1;
/** The lip's street id. */
export const LAUNCH_LIP_ID = `L-${LAUNCH_LIP_NODE}-${CITY_HIGHWAY_ROW}`;
/** The east lip's deck node: the last deck pad (TUNNEL_LAST_NODE - 1), one node in from the east portal. */
export const LAUNCH_LIP_EAST_NODE: number = TUNNEL_LAST_NODE - 1;
/** The east lip's street id. */
export const LAUNCH_LIP_EAST_ID = `L-${LAUNCH_LIP_EAST_NODE}-${CITY_HIGHWAY_ROW}`;
/**
 * Length of each lip, metres. At 7.9 percent it climbs about 10.9 m, to about 29.4 m, so a car at 150 km/h launched from
 * its far end clears the arch's crown and lands past the portal (the gate's threshold is set by this height). The lip is
 * carried over the open cut on an embankment and supported on a deck slab (launchSupport.ts).
 */
export const LAUNCH_LIP_LENGTH_METERS = 138;
/**
 * Grade of the lip: rise over run. The network's grade limit is 8 percent, so the lip is set just under it, at 7.9
 * percent (about 4.5 degrees). The flight study used 5 degrees (8.75 percent), which the road validator rejects.
 */
export const LAUNCH_LIP_GRADE = 0.079;
/** Pitch at the lip, radians, from the grade. */
export const LAUNCH_LIP_PITCH_RADIANS = Math.atan(LAUNCH_LIP_GRADE);
/** The flight zone beyond the lip's end, metres. Open to any height. */
export const LAUNCH_FLIGHT_ZONE_METERS = 40;
/** Heading of the west lip (west, along -x), radians. The city's headings are measured from +z, as in roadBuilders. */
export const LAUNCH_LIP_HEADING_WEST = -Math.PI / 2;
/** Heading of the east lip (east, along +x), radians. */
export const LAUNCH_LIP_HEADING_EAST = Math.PI / 2;

/** The deck node a lip springs from. */
export function launchLipNode(side: LaunchLipSide): number {
  return side === 'west' ? LAUNCH_LIP_NODE : LAUNCH_LIP_EAST_NODE;
}

/** The street id of a lip. */
export function launchLipId(side: LaunchLipSide): string {
  return side === 'west' ? LAUNCH_LIP_ID : LAUNCH_LIP_EAST_ID;
}

/** The heading of a lip, radians: west or east along the highway. */
export function launchLipHeading(side: LaunchLipSide): number {
  return side === 'west' ? LAUNCH_LIP_HEADING_WEST : LAUNCH_LIP_HEADING_EAST;
}

/** True for the west lip's street: the spur on the deck pad's west side. */
export function isLaunchLipStreet(i: number, j: number): boolean {
  return i === LAUNCH_LIP_NODE && j === CITY_HIGHWAY_ROW;
}

/** True for the east lip's street: the spur on the deck pad's east side. */
export function isEastLaunchLipStreet(i: number, j: number): boolean {
  return i === LAUNCH_LIP_EAST_NODE && j === CITY_HIGHWAY_ROW;
}

/** Height of the lip at distance s along it, metres: the deck node's height plus the climb at the launch pitch. */
export function launchLipHeightMeters(baseMeters: number, s: number): number {
  return baseMeters + s * LAUNCH_LIP_GRADE;
}

/**
 * Where a lip begins and ends along x, metres, for a lip on a deck pad whose edge is halfWidthMeters from its node. The
 * near end is the deck pad's edge; the far end is LAUNCH_LIP_LENGTH_METERS out, toward the portal. The lip lies on the
 * highway's centre line (z = nodeZ(CITY_HIGHWAY_ROW)), so x is the only horizontal coordinate it needs.
 */
export function launchLipSpan(side: LaunchLipSide, padHalfWidthMeters: number): { near: number; far: number; dir: 1 | -1 } {
  const node = launchLipNode(side);
  const dir = side === 'west' ? -1 : 1;
  const near = nodeX(node) + (side === 'west' ? -padHalfWidthMeters : padHalfWidthMeters);
  return { near, far: near + dir * LAUNCH_LIP_LENGTH_METERS, dir };
}

/** Start position of a lip: its deck pad's edge, at the deck node's height. */
export function launchLipStartFor(side: LaunchLipSide, padHalfWidthMeters: number): { x: number; y: number; z: number } {
  const node = launchLipNode(side);
  return { x: launchLipSpan(side, padHalfWidthMeters).near, y: nodeHeightMeters(node, CITY_HIGHWAY_ROW), z: nodeZ(CITY_HIGHWAY_ROW) };
}

/** Start position of the west lip: the deck pad's west edge, at the deck node's height. */
export function launchLipStart(padHalfWidthMeters: number): { x: number; y: number; z: number } {
  return launchLipStartFor('west', padHalfWidthMeters);
}
