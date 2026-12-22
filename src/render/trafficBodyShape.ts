/*
 * Smooth body shapes for traffic cars (NPC and police). Pure geometry: no three.js, so the tests can check it.
 *
 * Each type is four closed lofts, built with the same loft tool as the player's car (vehicleModel/loft.ts):
 *   body      the lower body, paint colour. Rounded corners, with the nose and tail tapering in a short radius.
 *   trimBand  the dark lower band along the sides and the ends. Replaces the old box bumpers.
 *   greenhouse the glass cabin. Its roof line rises and falls smoothly, so the windscreen and rear window slope.
 *   roof      a thin paint skin on top of the greenhouse, so the roof reads as paint, not glass.
 *
 * The outer dimensions are the type's collision box: width, rear-to-nose length, and height. The band sits 4 mm
 * proud of the body so the two never share a face (no flicker). Stations are spaced finer at the ends, where the
 * curves are.
 *
 * Coordinates: simulation space. Origin at the rear-axle centre on the ground, nose at +Z.
 */
import { trafficDimensions, type TrafficVehicleType } from '../traffic/trafficTypes';
import { buildLoft, type LoftMesh, type LoftStation } from './vehicleModel/loft';

export const CHASSIS_BOTTOM_METERS = 0.22;
export const ROOF_THICKNESS_METERS = 0.06;
/** Top of the dark lower band, metres above the ground. */
export const TRIM_BAND_TOP_METERS = 0.42;
/** How far the band stands proud of the body, metres. Keeps its faces apart from the body's faces. */
export const TRIM_BAND_PROUD_METERS = 0.004;
/** Length over which the nose and tail round off, metres. */
const END_RADIUS_METERS = 0.35;
const BODY_STATIONS = 44;
/** Odd, so one station sits exactly at the top of the greenhouse hump. */
const GREENHOUSE_STATIONS = 25;
/** Superellipse exponents: boxy enough to read as a car, with rounded corners. */
const BODY_EXPONENT = 3;
const GLASS_EXPONENT = 2.5;

export interface TrafficBodyShapes {
  readonly body: LoftMesh;
  readonly trimBand: LoftMesh;
  readonly greenhouse: LoftMesh;
  readonly roof: LoftMesh;
}

/** Stations from `from` to `to`, spaced finer at both ends (cosine spacing), so the curves at the ends are smooth. */
export function spacedStations(from: number, to: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => from + ((to - from) * (1 - Math.cos((Math.PI * i) / (count - 1)))) / 2);
}

/** 0 at the nose or tail, 1 once the body is at full width. Square-rooted, so the rounding is blunt, not pointed. */
export function endRounding(z: number, rear: number, nose: number): number {
  const edge = Math.min(z - rear, nose - z);
  return Math.sqrt(Math.min(1, Math.max(0, edge / END_RADIUS_METERS)));
}

/** The greenhouse's extent along the length, from the type's cabin setback and cabin length. Same rule as the box model. */
export function greenhouseExtent(type: TrafficVehicleType): { from: number; to: number } {
  const dims = trafficDimensions(type);
  const rear = -type.rearOverhangMeters;
  const length = dims.noseMeters - rear;
  const from = rear + type.model.cabinSetbackMeters;
  const to = Math.min(from + length * type.model.cabinLengthFraction, dims.noseMeters - 0.15);
  return { from, to };
}

/** Top of the greenhouse at a station: a smooth hump, at the lower body's top at each end. */
export function greenhouseTop(type: TrafficVehicleType, z: number): number {
  const { from, to } = greenhouseExtent(type);
  const t = Math.min(1, Math.max(0, (z - from) / (to - from)));
  const hump = Math.sin(Math.PI * t);
  const lowerTop = type.model.lowerBodyTopMeters;
  return lowerTop + (type.heightMeters - ROOF_THICKNESS_METERS - lowerTop) * hump;
}

export function buildTrafficBodyShapes(type: TrafficVehicleType): TrafficBodyShapes {
  const dims = trafficDimensions(type);
  const rear = -type.rearOverhangMeters;
  const nose = dims.noseMeters;
  const halfWidth = type.widthMeters / 2;
  const lowerTop = type.model.lowerBodyTopMeters;

  const bodyStations: LoftStation[] = spacedStations(rear, nose, BODY_STATIONS).map((z) => {
    const e = endRounding(z, rear, nose);
    return {
      z,
      bottom: CHASSIS_BOTTOM_METERS + 0.06 * (1 - e),
      top: lowerTop - 0.06 * (1 - e),
      halfWidth: halfWidth * (0.9 + 0.1 * e),
    };
  });

  // The band runs 4 mm past the body at both ends, so its end faces sit proud of the body's.
  const bandStations: LoftStation[] = spacedStations(rear - TRIM_BAND_PROUD_METERS, nose + TRIM_BAND_PROUD_METERS, BODY_STATIONS).map((z) => {
    const e = endRounding(z, rear, nose);
    return {
      z,
      bottom: CHASSIS_BOTTOM_METERS,
      top: TRIM_BAND_TOP_METERS,
      halfWidth: halfWidth * (0.9 + 0.1 * e) + TRIM_BAND_PROUD_METERS,
    };
  });

  const { from, to } = greenhouseExtent(type);
  const cabinHalf = (type.widthMeters * type.model.cabinWidthFraction) / 2;
  const glassStations: LoftStation[] = spacedStations(from, to, GREENHOUSE_STATIONS).map((z) => ({
    z,
    bottom: lowerTop - 0.04,
    top: greenhouseTop(type, z),
    halfWidth: cabinHalf,
  }));
  const roofStations: LoftStation[] = spacedStations(from, to, GREENHOUSE_STATIONS).map((z) => {
    const top = greenhouseTop(type, z);
    return { z, bottom: top - 0.02, top: top + ROOF_THICKNESS_METERS, halfWidth: cabinHalf * 1.02 };
  });

  return {
    body: buildLoft(bodyStations, BODY_EXPONENT),
    trimBand: buildLoft(bandStations, BODY_EXPONENT),
    greenhouse: buildLoft(glassStations, GLASS_EXPONENT),
    roof: buildLoft(roofStations, GLASS_EXPONENT),
  };
}
