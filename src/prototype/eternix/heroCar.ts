/*
 * The hero car's shape, as plain numbers. It is an original hatchback made for the ETERNIX prototype, not a copy of any
 * real car, and it is not the game's VehicleVisual. Everything is in metres. The nose points to +z, width runs along x,
 * and height runs along y. Each shell is a smooth loft (see heroLoft.ts) defined by three curves along z. This module is
 * pure, so the shape can be tested without three.js.
 */

import type { Curve } from './heroLoft';

export interface HeroCarDimensions {
  readonly wheelbaseMeters: number;
  readonly trackMeters: number;
  readonly wheelRadiusMeters: number;
  readonly wheelWidthMeters: number;
  readonly rimRadiusMeters: number;
  readonly spokeCount: number;
  readonly bodyWidthMeters: number;
  readonly cabinWidthMeters: number;
  readonly skirtHeightMeters: number;
  readonly stations: number;
  readonly ringSegments: number;
  readonly superellipseExponent: number;
}

/** One smooth shell: its z extent and the three curves that shape it. */
export interface ShellShape {
  readonly zRear: number;
  readonly zFront: number;
  readonly bottom: Curve;
  readonly top: Curve;
  readonly halfWidth: Curve;
}

export interface HeroCarWheel {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface HeroCarLight {
  readonly kind: 'head' | 'tail';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface HeroCarSpec {
  readonly body: ShellShape;
  readonly glass: ShellShape;
  readonly roof: ShellShape;
  readonly stations: number;
  readonly ringSegments: number;
  readonly superellipseExponent: number;
  readonly bodyWidth: number;
  readonly cabinWidth: number;
  /** Radius of the dark arch drawn on each flank, just larger than the tyre. */
  readonly archRadius: number;
  readonly wheels: readonly HeroCarWheel[];
  readonly lights: readonly HeroCarLight[];
  /** The side skirt runs under the body between these z values. */
  readonly skirt: { readonly zFrontMeters: number; readonly zRearMeters: number; readonly widthFraction: number; readonly y: number; readonly height: number };
}

/** Builds a curve from control points given as [z, value] pairs. */
function curve(points: readonly (readonly [number, number])[]): Curve {
  return { z: points.map((point) => point[0]), v: points.map((point) => point[1]) };
}

/** Multiplies a curve's values by a factor. Used to turn half-width fractions into metres. */
function scaled(source: Curve, factor: number): Curve {
  return { z: source.z, v: source.v.map((value) => value * factor) };
}

/** Shifts a curve's values by an offset. Used to place the roof above the glass. */
function shifted(source: Curve, offset: number): Curve {
  return { z: source.z, v: source.v.map((value) => value + offset) };
}

// Control points. Half-widths are fractions of the body's half-width, so the proportions survive a width change.
const BODY_TOP = curve([
  [-2.1, 0.64],
  [-2.0, 0.7],
  [-1.7, 0.8],
  [-0.9, 0.81],
  [0.8, 0.81],
  [1.15, 0.77],
  [1.9, 0.7],
  [2.12, 0.58],
]);
const BODY_BOTTOM = curve([
  [-2.1, 0.32],
  [-1.6, 0.22],
  [1.6, 0.22],
  [2.1, 0.34],
]);
const BODY_HALF_WIDTH_FRACTION = curve([
  [-2.1, 0.5],
  [-1.8, 0.9],
  [-0.6, 1],
  [1.2, 1],
  [1.9, 0.9],
  [2.12, 0.4],
]);
const GLASS_TOP = curve([
  [-1.62, 0.8],
  [-1.42, 1.04],
  [-1.15, 1.18],
  [0.2, 1.2],
  [0.6, 1.08],
  [0.86, 0.8],
]);
const GLASS_BOTTOM = curve([
  [-1.62, 0.7],
  [0.86, 0.7],
]);
const GLASS_HALF_WIDTH_FRACTION = curve([
  [-1.62, 0.78],
  [-1.2, 0.98],
  [0.3, 0.98],
  [0.86, 0.8],
]);

/** Roof: a painted cap over the glass. It is slightly inside the glass width and rises a little above its top. */
const ROOF_OFFSET_METRES = 0.02;
const ROOF_HALF_WIDTH_FRACTION = 0.97;
const ROOF_Z_REAR = -1.36;
const ROOF_Z_FRONT = 0.24;

export function buildHeroCarSpec(dimensions: HeroCarDimensions): HeroCarSpec {
  const frontZ = dimensions.wheelbaseMeters / 2;
  const rearZ = -dimensions.wheelbaseMeters / 2;
  const outerX = dimensions.trackMeters / 2;
  const bodyHalf = dimensions.bodyWidthMeters / 2;
  const cabinHalf = dimensions.cabinWidthMeters / 2;
  const headZ = 2.06;
  const tailZ = -2.1;
  return {
    body: {
      zRear: -2.1,
      zFront: 2.12,
      bottom: BODY_BOTTOM,
      top: BODY_TOP,
      halfWidth: scaled(BODY_HALF_WIDTH_FRACTION, bodyHalf),
    },
    glass: {
      zRear: -1.62,
      zFront: 0.86,
      bottom: GLASS_BOTTOM,
      top: GLASS_TOP,
      halfWidth: scaled(GLASS_HALF_WIDTH_FRACTION, cabinHalf),
    },
    roof: {
      zRear: ROOF_Z_REAR,
      zFront: ROOF_Z_FRONT,
      bottom: shifted(GLASS_TOP, -0.12),
      top: shifted(GLASS_TOP, ROOF_OFFSET_METRES),
      halfWidth: scaled(GLASS_HALF_WIDTH_FRACTION, cabinHalf * ROOF_HALF_WIDTH_FRACTION),
    },
    stations: dimensions.stations,
    ringSegments: dimensions.ringSegments,
    superellipseExponent: dimensions.superellipseExponent,
    bodyWidth: dimensions.bodyWidthMeters,
    cabinWidth: dimensions.cabinWidthMeters,
    archRadius: dimensions.wheelRadiusMeters + 0.06,
    wheels: [
      { x: -outerX, y: dimensions.wheelRadiusMeters, z: frontZ },
      { x: outerX, y: dimensions.wheelRadiusMeters, z: frontZ },
      { x: -outerX, y: dimensions.wheelRadiusMeters, z: rearZ },
      { x: outerX, y: dimensions.wheelRadiusMeters, z: rearZ },
    ],
    lights: [
      // Headlights: slim bars low on the nose.
      { kind: 'head', x: -0.44, y: 0.45, z: headZ, width: 0.4, height: 0.05, depth: 0.03 },
      { kind: 'head', x: 0.44, y: 0.45, z: headZ, width: 0.4, height: 0.05, depth: 0.03 },
      // Tail lamp: one bar across the rear, which is how the reference car's tail reads.
      { kind: 'tail', x: 0, y: 0.5, z: tailZ, width: 0.8, height: 0.06, depth: 0.03 },
    ],
    skirt: {
      // Kept inside the body's length and width, so it reads as trim and never sticks out past the ends.
      zFrontMeters: 1.5,
      zRearMeters: -1.5,
      widthFraction: 0.86,
      y: 0.22 + dimensions.skirtHeightMeters / 2,
      height: dimensions.skirtHeightMeters,
    },
  };
}
