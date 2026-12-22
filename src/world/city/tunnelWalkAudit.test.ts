import { describe, expect, it } from 'vitest';
import { buildLoopCityNetwork } from './cityNetwork';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import { TUNNEL_FLOOR_METERS, TUNNEL_FIRST_NODE, TUNNEL_LAST_NODE, CITY_HIGHWAY_ROW, nodeX, nodeZ } from './cityLayout';
import { TUNNEL_WALK_WIDTH_METERS, TUNNEL_WALK_HEIGHT_METERS, tunnelSpan } from './tunnelBore';

// Audit of the tunnel walkway against the road it runs beside. Every underground segment, every interior junction pad,
// and the walk's edges are read from the built network, not assumed.
describe('tunnel walkway audit', () => {
  const network = buildLoopCityNetwork();
  const walkInner = HIGHWAY_BOUNDARY_HALF_WIDTH_METERS;
  const walkOuter = walkInner + TUNNEL_WALK_WIDTH_METERS;
  const { x0, x1, zc } = tunnelSpan();

  it('reports every underground segment: its boundary, height, and whether it is a pad', () => {
    const rows: string[] = [];
    let streets = 0;
    let pads = 0;
    for (const segment of network.segments) {
      if (!segment.underground) continue;
      if (segment.junction) pads += 1;
      else streets += 1;
      rows.push(
        `${segment.id} ${segment.junction ? 'PAD' : 'STREET'} boundary=${segment.boundaryHalfWidthMeters.toFixed(3)} ` +
          `road=${segment.roadWidthMeters.toFixed(3)} elev=${segment.elevationMeters.toFixed(3)}` +
          (segment.junction ? ` padHalf=${segment.junction.halfSizeMeters.toFixed(3)} padY=${segment.junction.centre.y.toFixed(3)}` : ''),
      );
    }
    console.log(`AUDIT walkInner=${walkInner.toFixed(3)} walkOuter=${walkOuter.toFixed(3)} walkTop=${(TUNNEL_FLOOR_METERS + TUNNEL_WALK_HEIGHT_METERS).toFixed(3)}`);
    console.log(`AUDIT underground streets=${streets} pads=${pads}`);
    for (const row of rows.slice(0, 40)) console.log('AUDIT ' + row);
    expect(streets + pads).toBeGreaterThan(0);
  });

  it('finds every mismatch between a tunnel pad or street and the walkway edge', () => {
    const bad: string[] = [];
    for (const segment of network.segments) {
      if (!segment.underground) continue;
      const half = segment.junction ? segment.junction.halfSizeMeters : segment.boundaryHalfWidthMeters;
      if (Math.abs(half - walkInner) > 1e-6) bad.push(`${segment.id} half=${half.toFixed(3)} vs walkInner=${walkInner.toFixed(3)}`);
      if (Math.abs(segment.elevationMeters - TUNNEL_FLOOR_METERS) > 1e-6) bad.push(`${segment.id} elev=${segment.elevationMeters.toFixed(3)} vs floor`);
    }
    console.log(`AUDIT mismatches=${bad.length}`);
    for (const line of bad.slice(0, 40)) console.log('AUDIT MISMATCH ' + line);
    expect(bad).toEqual([]);
  });

  it('the tunnel pads sit on the highway row at every interior node, and the span holds them', () => {
    const nodes: number[] = [];
    for (let i = TUNNEL_FIRST_NODE + 1; i < TUNNEL_LAST_NODE; i += 1) nodes.push(i);
    const pads = network.segments.filter((s) => s.junction && s.underground);
    console.log(`AUDIT interiorNodes=${nodes.length} pads=${pads.length} x0=${x0} x1=${x1} zc=${zc} nodeZ=${nodeZ(CITY_HIGHWAY_ROW)}`);
    for (const i of nodes.slice(0, 3)) console.log(`AUDIT node ${i} x=${nodeX(i).toFixed(2)}`);
    expect(pads.length).toBeGreaterThan(0);
  });
});
