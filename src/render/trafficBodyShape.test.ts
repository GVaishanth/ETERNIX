import { describe, expect, it } from 'vitest';
import { trafficDimensions, TRAFFIC_ROSTER, type TrafficVehicleType } from '../traffic/trafficTypes';
import {
  buildTrafficBodyShapes,
  CHASSIS_BOTTOM_METERS,
  ROOF_THICKNESS_METERS,
  TRIM_BAND_PROUD_METERS,
  endRounding,
  greenhouseExtent,
  greenhouseTop,
  spacedStations,
} from './trafficBodyShape';
import type { LoftMesh } from './vehicleModel/loft';

/** Bounds of a loft's vertices: x, y, z minimum and maximum. */
function bounds(mesh: LoftMesh): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      const v = mesh.positions[i + k]!;
      min[k] = Math.min(min[k]!, v);
      max[k] = Math.max(max[k]!, v);
    }
  }
  return { min, max };
}

/** Height of the body's top at a given z, from the stations (linear between samples). */
function bodyTopAt(type: TrafficVehicleType, z: number): number {
  const rear = -type.rearOverhangMeters;
  const nose = trafficDimensions(type).noseMeters;
  const e = endRounding(z, rear, nose);
  return type.model.lowerBodyTopMeters - 0.06 * (1 - e);
}

describe('traffic body shapes', () => {
  it('every loft is finite and its indices point at real vertices', () => {
    for (const type of TRAFFIC_ROSTER) {
      const shapes = buildTrafficBodyShapes(type);
      for (const mesh of [shapes.body, shapes.trimBand, shapes.greenhouse, shapes.roof]) {
        expect(mesh.positions.every(Number.isFinite)).toBe(true);
        const vertexCount = mesh.positions.length / 3;
        expect(mesh.indices.every((index) => Number.isInteger(index) && index >= 0 && index < vertexCount)).toBe(true);
        expect(mesh.indices.length % 3).toBe(0);
      }
    }
  });

  it('the body, band, and roof fill the collision box; the body stays inside it', () => {
    for (const type of TRAFFIC_ROSTER) {
      const dims = trafficDimensions(type);
      const shapes = buildTrafficBodyShapes(type);
      const body = bounds(shapes.body);
      expect(body.max[0]).toBeLessThanOrEqual(type.widthMeters / 2 + 1e-9);
      expect(body.min[0]).toBeGreaterThanOrEqual(-type.widthMeters / 2 - 1e-9);
      expect(body.min[2]).toBeCloseTo(-type.rearOverhangMeters, 6);
      expect(body.max[2]).toBeCloseTo(dims.noseMeters, 6);
      expect(bounds(shapes.roof).max[1]).toBeCloseTo(type.heightMeters, 6);
      expect(body.min[1]).toBeCloseTo(CHASSIS_BOTTOM_METERS, 6);
    }
  });

  it('the trim band stands at most 4 mm proud of the body, so it never shares a face with it', () => {
    for (const type of TRAFFIC_ROSTER) {
      const band = bounds(buildTrafficBodyShapes(type).trimBand);
      const dims = trafficDimensions(type);
      expect(band.max[2]).toBeLessThanOrEqual(dims.noseMeters + TRIM_BAND_PROUD_METERS + 1e-9);
      expect(band.min[2]).toBeGreaterThanOrEqual(-type.rearOverhangMeters - TRIM_BAND_PROUD_METERS - 1e-9);
      expect(band.max[0]).toBeLessThanOrEqual(type.widthMeters / 2 + TRIM_BAND_PROUD_METERS + 1e-9);
    }
  });

  it('the greenhouse is set into the body: its base sits below the body top along its whole length', () => {
    for (const type of TRAFFIC_ROSTER) {
      const { from, to } = greenhouseExtent(type);
      for (const z of spacedStations(from, to, 60)) {
        expect(type.model.lowerBodyTopMeters - 0.04).toBeLessThan(bodyTopAt(type, z) + 1e-9);
      }
    }
  });

  it('the roof line rises and falls without steps', () => {
    for (const type of TRAFFIC_ROSTER) {
      const { from, to } = greenhouseExtent(type);
      let previous = greenhouseTop(type, from);
      for (let i = 1; i <= 400; i += 1) {
        const z = from + ((to - from) * i) / 400;
        const top = greenhouseTop(type, z);
        expect(Math.abs(top - previous)).toBeLessThan(0.02);
        previous = top;
      }
      expect(Math.max(...spacedStations(from, to, 401).map((z) => greenhouseTop(type, z)))).toBeCloseTo(type.heightMeters - ROOF_THICKNESS_METERS, 6);
    }
  });

  it('stations run from end to end, strictly increasing, with finer spacing at the ends', () => {
    const stations = spacedStations(-1, 3, 10);
    expect(stations[0]).toBeCloseTo(-1, 12);
    expect(stations[stations.length - 1]).toBeCloseTo(3, 12);
    for (let i = 1; i < stations.length; i += 1) expect(stations[i]!).toBeGreaterThan(stations[i - 1]!);
    const firstGap = stations[1]! - stations[0]!;
    const middleGap = stations[5]! - stations[4]!;
    expect(firstGap).toBeLessThan(middleGap);
  });
});
