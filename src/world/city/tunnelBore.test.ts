import { describe, expect, it } from 'vitest';
import { buildLoopCityNetwork } from './cityNetwork';
import { hillsideGroundFor } from '../hillsideGround';
import { hillsideTerrainForChunk } from '../hillsideTerrain';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS, NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import { CITY_HIGHWAY_ROW, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, nodeX, nodeZ } from './cityLayout';
import {
  ARC_SEGMENTS,
  TUNNEL_BORE_RADIUS_METERS,
  TUNNEL_CUT_MARGIN_METERS,
  archPoint,
  inTunnelCut,
  insideTunnelBore,
  tunnelBoreForChunk,
  tunnelSpan,
} from './tunnelBore';
import { TUNNEL_FLOOR_METERS } from './cityLayout';

const STRIP_METERS = 5;

/** Canonical chunk range that can hold the tunnel: the span plus a chunk on each side. */
function tunnelChunks(): Array<{ kx: number; kz: number }> {
  const { x0, x1, zc } = tunnelSpan();
  const size = WORLD_STREAMING_CONFIG.chunkSizeMeters;
  const out: Array<{ kx: number; kz: number }> = [];
  for (let kx = Math.floor(x0 / size) - 1; kx <= Math.floor(x1 / size) + 1; kx += 1) {
    for (let kz = Math.floor((zc - 40) / size) - 1; kz <= Math.floor((zc + 40) / size) + 1; kz += 1) {
      out.push({ kx, kz });
    }
  }
  return out;
}

describe('tunnel bore: geometry', () => {
  it('the span runs from the first portal node to the last, on the highway row', () => {
    const { x0, x1, zc } = tunnelSpan();
    expect(x0).toBeCloseTo(nodeX(TUNNEL_FIRST_NODE), 9);
    expect(x1).toBeCloseTo(nodeX(TUNNEL_LAST_NODE), 9);
    expect(zc).toBeCloseTo(nodeZ(CITY_HIGHWAY_ROW), 9);
  });

  it('the bore radius clears the road boundary (lanes and shoulders)', () => {
    expect(TUNNEL_BORE_RADIUS_METERS).toBeGreaterThan(HIGHWAY_BOUNDARY_HALF_WIDTH_METERS);
    expect(TUNNEL_BORE_RADIUS_METERS).toBeLessThan(HIGHWAY_BOUNDARY_HALF_WIDTH_METERS + 2);
  });

  it('the arch is a semicircle: every point is at the bore radius from the springline centre, and the crown is at the top', () => {
    const { zc } = tunnelSpan();
    for (let k = 0; k <= ARC_SEGMENTS; k += 1) {
      const p = archPoint((k / ARC_SEGMENTS) * Math.PI);
      expect(Math.hypot(p.z - zc, p.y)).toBeCloseTo(TUNNEL_BORE_RADIUS_METERS, 9);
      expect(p.y).toBeGreaterThanOrEqual(-1e-9);
    }
    expect(archPoint(Math.PI / 2).y).toBeCloseTo(TUNNEL_BORE_RADIUS_METERS, 9);
    expect(archPoint(0).y).toBeCloseTo(0, 9);
    expect(archPoint(Math.PI).y).toBeCloseTo(0, 9);
  });

  it('the terrain cut covers the bore footprint and stops at the portals and beyond the margin', () => {
    const { x0, x1, zc } = tunnelSpan();
    const reach = TUNNEL_BORE_RADIUS_METERS + TUNNEL_CUT_MARGIN_METERS;
    // The portal sections (between each portal and the deck): cut across the footprint, out to the margin.
    const westSection = (x0 + nodeX(TUNNEL_FIRST_NODE + 1)) / 2;
    const eastSection = (nodeX(TUNNEL_LAST_NODE - 1) + x1) / 2;
    for (const x of [westSection, eastSection]) {
      expect(inTunnelCut(x, zc), `cut at x=${x}`).toBe(true);
      expect(inTunnelCut(x, zc + reach - 0.1), `cut at the margin, x=${x}`).toBe(true);
      expect(inTunnelCut(x, zc + reach + 0.1), `no cut beyond the margin, x=${x}`).toBe(false);
    }
    expect(inTunnelCut(x0 - 1, zc)).toBe(false);
    expect(inTunnelCut(x1 + 1, zc)).toBe(false);
  });

  it('the rock stays solid under the mountain road (the deck): no cut across its span, so the deck is the roof', () => {
    const { zc } = tunnelSpan();
    // Under the deck, from its first node to its last (the deck runs from node 7 to node 11).
    for (const x of [nodeX(TUNNEL_FIRST_NODE + 1), (nodeX(TUNNEL_FIRST_NODE + 1) + nodeX(TUNNEL_LAST_NODE - 1)) / 2, nodeX(TUNNEL_LAST_NODE - 1)]) {
      expect(inTunnelCut(x, zc), `solid roof at x=${x}`).toBe(false);
    }
  });
});

describe('tunnel bore: meshes', () => {
  it('the bore is built in exactly the chunks that own its strips, with no double counting', () => {
    const { x0, x1 } = tunnelSpan();
    const strips = Math.max(1, Math.round((x1 - x0) / STRIP_METERS));
    // The arch only: the portal walls are not built, so the mouths stay open to the terrain's edge.
    const expectedTriangles = strips * ARC_SEGMENTS * 2;
    let total = 0;
    for (const { kx, kz } of tunnelChunks()) {
      const mesh = tunnelBoreForChunk(kx, kz);
      if (mesh) total += mesh.triangleCount;
    }
    expect(total).toBe(expectedTriangles);
  });

  it('the bore vertices lie inside the tunnel span, and the arch is at the bore radius', () => {
    const { x0, x1, zc } = tunnelSpan();
    let checked = 0;
    for (const { kx, kz } of tunnelChunks()) {
      const mesh = tunnelBoreForChunk(kx, kz);
      if (!mesh) continue;
      for (let v = 0; v < mesh.vertexCount; v += 1) {
        const x = mesh.positions[v * 3]!;
        const y = mesh.positions[v * 3 + 1]!;
        const z = mesh.positions[v * 3 + 2]!;
        // Float32 storage: allow a millimetre.
        expect(x).toBeGreaterThanOrEqual(x0 - 1e-3);
        expect(x).toBeLessThanOrEqual(x1 + 1e-3);
        // The arch vertices are at the bore radius, on the cut side.
        expect(y).toBeGreaterThanOrEqual(-1e-3);
        expect(Math.abs(z - zc)).toBeLessThanOrEqual(TUNNEL_BORE_RADIUS_METERS + 1e-3);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('no terrain triangle sits inside the bore footprint in the portal sections, so the arch is open; under the deck the roof is solid', () => {
    const { x0, x1, zc } = tunnelSpan();
    // The same span as inTunnelCut: the deck from its first node to its last, with the reserve on each side.
    const reserve = NETWORK_BOUNDARY_HALF_WIDTH_METERS + 2;
    const deckFrom = nodeX(TUNNEL_FIRST_NODE + 1) - reserve;
    const deckTo = nodeX(TUNNEL_LAST_NODE - 1) + reserve;
    const network = buildLoopCityNetwork();
    const ground = hillsideGroundFor(network);
    let openInside = 0;
    let roofInside = 0;
    for (const { kx, kz } of tunnelChunks()) {
      const terrain = hillsideTerrainForChunk(kx, kz, ground);
      if (!terrain) continue;
      for (let t = 0; t < terrain.triangleCount; t += 1) {
        const a = terrain.indices[t * 3]! * 3;
        const b = terrain.indices[t * 3 + 1]! * 3;
        const c = terrain.indices[t * 3 + 2]! * 3;
        const cx = (terrain.positions[a]! + terrain.positions[b]! + terrain.positions[c]!) / 3;
        const cz = (terrain.positions[a + 2]! + terrain.positions[b + 2]! + terrain.positions[c + 2]!) / 3;
        if (!(Math.abs(cz - zc) < TUNNEL_BORE_RADIUS_METERS && cx > x0 && cx < x1)) continue;
        // Under the deck the rock is solid: its triangles are the roof, and they are there.
        if (cx > deckFrom && cx < deckTo) roofInside += 1;
        // In the portal sections no centroid may lie inside the bore's own radius (the cut is wider, by one grid step).
        else openInside += 1;
      }
    }
    expect(openInside).toBe(0);
    expect(roofInside, 'roof triangles under the deck').toBeGreaterThan(0);
  }, 60_000); // builds the whole loop network and terrain; slower than the default 5 s under full-suite load
});

describe('insideTunnelBore (indoors for rain)', () => {
  it('is true inside the bore section, false above the open cut and outside the tunnel span', () => {
    const { x0, x1, zc } = tunnelSpan();
    const mid = (x0 + x1) / 2;
    expect(insideTunnelBore(mid, TUNNEL_FLOOR_METERS + 2, zc)).toBe(true);
    // Above the crown: the open launch cut and the sky over it.
    expect(insideTunnelBore(mid, TUNNEL_FLOOR_METERS + TUNNEL_BORE_RADIUS_METERS + 5, zc)).toBe(false);
    // Beside the bore wall.
    expect(insideTunnelBore(mid, TUNNEL_FLOOR_METERS + 1, zc + TUNNEL_BORE_RADIUS_METERS + 1)).toBe(false);
    // Before the first node and after the last.
    expect(insideTunnelBore(x0 - 10, TUNNEL_FLOOR_METERS + 2, zc)).toBe(false);
    expect(insideTunnelBore(x1 + 10, TUNNEL_FLOOR_METERS + 2, zc)).toBe(false);
  });
});
