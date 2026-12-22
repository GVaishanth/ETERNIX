import { describe, expect, it } from 'vitest';
import { buildCityNetwork, buildLoopCityNetwork } from '../world/city/cityNetwork';
import { POND_CENTRE_X, POND_CENTRE_Z, POND_RIM_RADIUS_M, POND_WATER_RADIUS_M } from '../world/city/pondLayout';
import { TUNNEL_BORE_RADIUS_METERS, tunnelSpan } from '../world/city/tunnelBore';
import { buildMinimapModel, minimapBounds, toStaticPixels } from './minimapModel';

/*
 * The minimap draws the Division 3 pond and the mountain tunnel. Both come from the same layout the world uses, so the
 * map cannot drift from the game.
 */

describe('minimap: pond and tunnel', () => {
  const finite = buildMinimapModel(buildCityNetwork());
  const loop = buildMinimapModel(buildLoopCityNetwork());

  it('takes the pond centre and radii from the pond layout', () => {
    expect(finite.pond.centre).toEqual({ x: POND_CENTRE_X, z: POND_CENTRE_Z });
    expect(finite.pond.waterRadiusM).toBe(POND_WATER_RADIUS_M);
    expect(finite.pond.rimRadiusM).toBe(POND_RIM_RADIUS_M);
    expect(loop.pond).toEqual(finite.pond);
  });

  it('takes the tunnel from the bore layout: one bore, along x at the highway row, with the bore radius', () => {
    const span = tunnelSpan();
    expect(finite.tunnels).toHaveLength(1);
    expect(finite.tunnels[0]).toEqual({ x0: span.x0, x1: span.x1, z: span.zc, radiusM: TUNNEL_BORE_RADIUS_METERS });
    expect(finite.tunnels[0]?.x1).toBeGreaterThan(finite.tunnels[0]?.x0 ?? 0);
    expect(loop.tunnels).toEqual(finite.tunnels);
  });

  it('keeps the whole pond and the whole tunnel inside the static map, so both are drawn', () => {
    for (const model of [finite, loop]) {
      const b = model.bounds;
      const p = model.pond;
      expect(p.centre.x - p.rimRadiusM).toBeGreaterThan(b.minX);
      expect(p.centre.x + p.rimRadiusM).toBeLessThan(b.maxX);
      expect(p.centre.z - p.rimRadiusM).toBeGreaterThan(b.minZ);
      expect(p.centre.z + p.rimRadiusM).toBeLessThan(b.maxZ);
      const t = model.tunnels[0];
      expect(t).toBeDefined();
      if (t) {
        expect(t.x0).toBeGreaterThan(b.minX);
        expect(t.x1).toBeLessThan(b.maxX);
        expect(t.z).toBeGreaterThan(b.minZ);
        expect(t.z).toBeLessThan(b.maxZ);
      }
    }
  });

  it('places the pond and tunnel on the map at the right pixels (north is up)', () => {
    const b = minimapBounds(buildCityNetwork());
    const pond = toStaticPixels(b, POND_CENTRE_X, POND_CENTRE_Z);
    const tunnel = toStaticPixels(b, tunnelSpan().x0, tunnelSpan().zc);
    expect(pond.px).toBeGreaterThan(0);
    expect(tunnel.px).toBeLessThan(pond.px);
    // The pond lies north of the tunnel row (higher z), so it sits higher on the map (smaller py).
    expect(pond.py).toBeLessThan(tunnel.py);
  });
});
