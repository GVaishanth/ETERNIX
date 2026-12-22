import { describe, expect, it } from 'vitest';
import { buildLoopCityNetwork } from './cityNetwork';
import { CITY_HIGHWAY_ROW, CITY_NODE_SPACING_METERS, TUNNEL_FIRST_NODE, nodeX, nodeZ } from './cityLayout';
import { TOLL_GATE_ID_PREFIX, TOLL_GATE_SPACING_NODES, tollGateLayouts, type TollGateStyle } from './tollGate';
import { TUNNEL_BORE_RADIUS_METERS } from './tunnelBore';

const network = buildLoopCityNetwork();
const layouts = tollGateLayouts(network);

describe('toll gate layout', () => {
  it('has three gates, each on its own street of the highway row', () => {
    expect(layouts).toHaveLength(3);
    const streets = layouts.map((gate) => gate.streetId);
    expect(new Set(streets).size).toBe(3);
    for (const gate of layouts) {
      expect(gate.id.startsWith(TOLL_GATE_ID_PREFIX)).toBe(true);
    }
    expect(new Set(layouts.map((gate) => gate.id)).size).toBe(3);
  });

  it('keeps every pair of gates at least eight blocks apart, along the highway', () => {
    const xs = layouts.map((gate) => gate.x).sort((a, b) => a - b);
    for (let k = 1; k < xs.length; k += 1) {
      expect((xs[k] ?? 0) - (xs[k - 1] ?? 0)).toBeGreaterThanOrEqual(TOLL_GATE_SPACING_NODES * CITY_NODE_SPACING_METERS - 1e-6);
    }
  });

  it('gives each gate a different style, the three canopy designs', () => {
    const styles: TollGateStyle[] = ['wave-canopy', 'truss-arch', 'sunset-gantry'];
    expect(layouts.map((gate) => gate.style)).toEqual(styles);
  });

  it('stands at the middle of its street, on the highway row', () => {
    for (const gate of layouts) {
      const i = Number(/^H-(-?\d+)-/.exec(gate.streetId)?.[1]);
      expect(i).toBeGreaterThanOrEqual(TUNNEL_FIRST_NODE + 1);
      expect(gate.z).toBe(nodeZ(CITY_HIGHWAY_ROW));
      expect(gate.x).toBeGreaterThan(nodeX(i));
      expect(gate.x).toBeLessThan(nodeX(i + 1));
    }
  });

  it('puts the first gate on the deck over the tunnel, and the others on the surface highway', () => {
    const [first, ...rest] = layouts;
    expect(first?.streetId).toBe(`H-${TUNNEL_FIRST_NODE + 1}-${CITY_HIGHWAY_ROW}-M`);
    const tunnel = network.segments.find((segment) => segment.id === `H-${TUNNEL_FIRST_NODE + 1}-${CITY_HIGHWAY_ROW}`);
    expect(tunnel?.underground).toBe(true);
    for (const gate of rest) expect(gate.streetId.endsWith('-M')).toBe(false);
  });

  it('sits at the middle height of each street, and the deck gate clear of the bore crown', () => {
    for (const gate of layouts) {
      const street = network.segments.find((segment) => segment.id === gate.streetId);
      const [a, b] = street?.ports ?? [];
      expect(a && b, `ports of ${gate.streetId}`).toBeTruthy();
      expect(gate.y).toBeCloseTo(((a?.position.y ?? 0) + (b?.position.y ?? 0)) / 2, 6);
    }
    expect(layouts[0]?.y ?? 0).toBeGreaterThan(TUNNEL_BORE_RADIUS_METERS);
  });

  it('spans the deck road width', () => {
    for (const gate of layouts) {
      const deck = network.segments.find((segment) => segment.id === gate.streetId);
      expect(gate.halfWidthMeters).toBeGreaterThanOrEqual(deck?.boundaryHalfWidthMeters ?? Infinity);
    }
  });
});
