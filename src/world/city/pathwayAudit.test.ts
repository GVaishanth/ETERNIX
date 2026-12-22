import { describe, expect, it } from 'vitest';
import { buildLoopCityNetwork } from './cityNetwork';
import { junctionCurbsWhole, kerbLayoutOf } from './junctionCurbs';
import { tunnelWalkWhole, tunnelSpan, TUNNEL_WALK_WIDTH_METERS } from './tunnelBore';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import type { MeshBuffers } from '../roadMeshData';

// Point-in-triangle in the ground plane (x, z) over a mesh's triangles. True when any triangle covers the point.
function coveredXZ(mesh: MeshBuffers | null, x: number, z: number): boolean {
  if (!mesh) return false;
  const p = mesh.positions;
  const idx = mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3;
    const ax = p[a]!, az = p[a + 2]!, bx = p[b]!, bz = p[b + 2]!, cx = p[c]!, cz = p[c + 2]!;
    const d1 = (x - bx) * (az - bz) - (ax - bx) * (z - bz);
    const d2 = (x - cx) * (bz - cz) - (bx - cx) * (z - cz);
    const d3 = (x - ax) * (cz - az) - (cx - ax) * (z - az);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    if (!(neg && pos)) {
      // Degenerate triangles (zero area) cover nothing; skip them.
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (Math.abs(area) > 1e-9) return true;
    }
  }
  return false;
}

describe('pathway audit: walkways on the built city', () => {
  const network = buildLoopCityNetwork();
  const walk = junctionCurbsWhole(network)?.walk ?? null;
  const tunnel = tunnelWalkWhole();

  it('the tunnel walk covers both sides at every 2.5 m along the span', () => {
    const { x0, x1, zc } = tunnelSpan();
    const inner = HIGHWAY_BOUNDARY_HALF_WIDTH_METERS;
    const mid = inner + TUNNEL_WALK_WIDTH_METERS / 2;
    const gaps: string[] = [];
    let samples = 0;
    for (let x = x0 + 0.5; x < x1; x += 2.5) {
      for (const side of [-1, 1]) {
        samples += 1;
        if (!coveredXZ(tunnel, x, zc + side * mid)) gaps.push(`x=${x.toFixed(1)} side=${side}`);
      }
    }
    console.log(`PATHWAY tunnel samples=${samples} gaps=${gaps.length}`);
    for (const g of gaps.slice(0, 30)) console.log('PATHWAY TUNNEL GAP ' + g);
    expect(gaps).toEqual([]);
  });

  it('every junction corner with both arms has walk surface at its far corner', () => {
    const VERTICAL = ['north', 'south'] as const;
    const HORIZONTAL = ['east', 'west'] as const;
    let corners = 0;
    let oneArm = 0;
    const missing: string[] = [];
    for (const segment of network.segments) {
      if (!segment.junction || segment.underground) continue;
      const { centre, halfSizeMeters: h } = segment.junction;
      const port = (id: string) => segment.ports.find((p) => p.id === id);
      for (const v of VERTICAL) {
        for (const hz of HORIZONTAL) {
          const pv = port(v);
          const ph = port(hz);
          if (!pv && !ph) continue;
          if (!pv || !ph) {
            oneArm += 1;
            continue;
          }
          corners += 1;
          const sx = hz === 'east' ? 1 : -1;
          // The same signs as junctionCurbs.ts QUADRANTS: north is +z, south is -z, east is +x, west is -x.
          const sz = v === 'north' ? 1 : -1;
          const x = centre.x + sx * (h - 0.5);
          const z = centre.z + sz * (h - 0.5);
          if (!coveredXZ(walk, x, z)) missing.push(`${segment.id} ${v}-${hz} far corner (${x.toFixed(1)}, ${z.toFixed(1)})`);
        }
      }
    }
    console.log(`PATHWAY junction corners with both arms=${corners} one-arm quadrants=${oneArm} missingWalk=${missing.length}`);
    for (const m of missing.slice(0, 40)) console.log('PATHWAY JUNCTION GAP ' + m);
    expect(missing).toEqual([]);
  });

  it('every junction kerb stub meets a street kerb at its footprint edge, unless its arm is a dead end', () => {
    const { runs } = kerbLayoutOf(network);
    const streetEnds = runs.filter((r) => r.kind === 'street').flatMap((r) => [r.a, r.b]);
    const stubs = runs.filter((r) => r.kind === 'stub');
    // Ports that some connection joins to another segment. An arm port with none is a dead end: the road stops at the pad.
    const connected = new Map<string, string>();
    for (const c of network.connections) {
      connected.set(`${c.a.segmentId}:${c.a.portId}`, c.b.segmentId);
      connected.set(`${c.b.segmentId}:${c.b.portId}`, c.a.segmentId);
    }
    const byId = new Map(network.segments.map((seg) => [seg.id, seg]));
    const neighbourTypes = new Map<string, number>();
    const TOL = 0.05;
    const gaps: string[] = [];
    let deadEnds = 0;
    let nonCityEnds = 0;
    let matched = 0;
    for (const stub of stubs) {
      // The loop world repeats every period: a point and its copy one period away are the same place.
      const P = network.periodMeters;
      const same = (a: number, b: number): boolean => {
        if (P === null || P === undefined) return Math.abs(a - b) <= TOL;
        const d = (((a - b + P / 2) % P) + P) % P - P / 2;
        return Math.abs(d) <= TOL;
      };
      const hit = streetEnds.some((e) => same(e.x, stub.b.x) && same(e.z, stub.b.z));
      if (hit) {
        matched += 1;
        continue;
      }
      // The stub's arm: the junction port nearest its footprint end.
      const junction = network.segments.find((seg) => seg.id === stub.segmentId);
      const port = junction?.ports.reduce<{ id: string; d: number } | null>((best, candidate) => {
        const d = Math.hypot(candidate.position.x - stub.b.x, candidate.position.z - stub.b.z);
        return best === null || d < best.d ? { id: candidate.id, d } : best;
      }, null);
      if (port && !connected.has(`${stub.segmentId}:${port.id}`)) {
        deadEnds += 1;
        continue;
      }
      // The arm leads to a road that is not a city street (a highway has shoulders and barriers, not kerbs): the kerb ends there.
      const neighbour = port ? byId.get(connected.get(`${stub.segmentId}:${port.id}`) ?? '') : undefined;
      if (neighbour) {
        const type = `${neighbour.kind}/${neighbour.roadType}`;
        neighbourTypes.set(type, (neighbourTypes.get(type) ?? 0) + 1);
        if (!(neighbour.kind === 'straight' && neighbour.roadType === 'city')) {
          nonCityEnds += 1;
          continue;
        }
      }
      gaps.push(`${stub.segmentId} stub end (${stub.b.x.toFixed(2)}, ${stub.b.z.toFixed(2)}) arm=${port?.id ?? 'none'}`);
    }
    console.log(`PATHWAY kerb stubs=${stubs.length} matched=${matched} deadEnds=${deadEnds} nonCityEnds=${nonCityEnds} gaps=${gaps.length}`);
    console.log('PATHWAY neighbour types ' + JSON.stringify([...neighbourTypes]));
    for (const g of gaps.slice(0, 30)) console.log('PATHWAY KERB GAP ' + g);
    expect(gaps).toEqual([]);
  }, 120_000);
});
