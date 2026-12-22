/*
 * The pond (Division 3). A sunken pond in the countryside, in the street block beside the highway. No bridge: the highway
 * runs past the pond at ground level. These tests fix the site, the clearance from the streets, the pond's ground, the
 * meshes, and the scenery kept clear of the pond.
 */
import { describe, expect, it } from 'vitest';
import { CAREER_RACE_EVENTS } from '../../career/careerRaces';
import { buildRaceRoute } from '../../race/raceRoute';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import { hillsideGroundFor } from '../hillsideGround';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { pondMeshesForChunk } from '../pondPatch';
import { buildLoopCityNetwork } from './cityNetwork';
import {
  POND_BLOCK_I,
  POND_BLOCK_J,
  POND_CENTRE_X,
  POND_CENTRE_Z,
  POND_DEPTH_METERS,
  POND_FOOT_RADIUS_M,
  POND_RIM_RADIUS_M,
  POND_WATER_METERS,
  POND_WATER_RADIUS_M,
  pondGroundAt,
} from './pondLayout';
import { buildCityScenery, buildStreetLamps } from './cityScenery';
import { CITY_CELL_INDEX_MAX, CITY_CELL_INDEX_MIN, CITY_DIVISION3_HIGHWAY_ROW, CITY_NODE_SPACING_METERS, districtOfCell, nodeX, nodeZ } from './cityLayout';

const EPS = 1e-6;
const network = buildLoopCityNetwork();
const graph = buildLaneGraph(network);
const ground = hillsideGroundFor(network);

function distanceToPond(x: number, z: number): number {
  return Math.hypot(x - POND_CENTRE_X, z - POND_CENTRE_Z);
}

describe('pond: the site', () => {
  it('sits in the countryside: its block is countryside', () => {
    expect(districtOfCell(POND_BLOCK_I, POND_BLOCK_J)).toBe('countryside');
  });

  it('is the middle of its block, between the highway (row 15) and the row to its south', () => {
    expect(POND_CENTRE_X).toBeCloseTo(nodeX(POND_BLOCK_I) + CITY_NODE_SPACING_METERS / 2, 6);
    expect(POND_CENTRE_Z).toBeCloseTo(nodeZ(POND_BLOCK_J) + CITY_NODE_SPACING_METERS / 2, 6);
    expect(POND_BLOCK_J + 1).toBe(CITY_DIVISION3_HIGHWAY_ROW);
  });

  it('the whole footprint lies inside its block, clear of every street by at least 5 m', () => {
    const half = CITY_NODE_SPACING_METERS / 2;
    const clearance = half - POND_FOOT_RADIUS_M;
    expect(clearance).toBeGreaterThanOrEqual(5);
    expect(POND_CENTRE_X - nodeX(POND_BLOCK_I)).toBeGreaterThanOrEqual(POND_FOOT_RADIUS_M + 5);
    expect(nodeX(POND_BLOCK_I + 1) - POND_CENTRE_X).toBeGreaterThanOrEqual(POND_FOOT_RADIUS_M + 5);
    expect(POND_CENTRE_Z - nodeZ(POND_BLOCK_J)).toBeGreaterThanOrEqual(POND_FOOT_RADIUS_M + 5);
    expect(nodeZ(POND_BLOCK_J + 1) - POND_CENTRE_Z).toBeGreaterThanOrEqual(POND_FOOT_RADIUS_M + 5);
  });

  it('no street or junction comes within the pond footprint (the highway included)', () => {
    for (const lane of graph.lanes) {
      for (const p of lane.points) {
        expect(distanceToPond(p.x, p.z), `${lane.id} at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`).toBeGreaterThan(POND_FOOT_RADIUS_M + 5);
      }
    }
  }, 30_000);

  it('the highway row still runs past the pond', () => {
    expect(network.segments.map((segment) => segment.id).filter((id) => id.includes('-' + CITY_DIVISION3_HIGHWAY_ROW + '-') && id.startsWith('H-'))).not.toHaveLength(0);
  });

  it('the Division 3 highway run still routes over the highway', () => {
    const event = CAREER_RACE_EVENTS.find((candidate) => candidate.id === 'career-highway-run-race');
    expect(event).toBeDefined();
    const result = buildRaceRoute(event!, graph);
    expect(result.valid).toBe(true);
  });
});

describe('pond: the ground', () => {
  it('the bed is below ground, the rim stands just below ground level, and the ground returns to the natural zero at the foot', () => {
    expect(pondGroundAt(POND_CENTRE_X, POND_CENTRE_Z)).toBeCloseTo(-POND_DEPTH_METERS, 9);
    expect(pondGroundAt(POND_CENTRE_X + POND_RIM_RADIUS_M, POND_CENTRE_Z)).toBeCloseTo(-0.6, 9);
    expect(pondGroundAt(POND_CENTRE_X + POND_FOOT_RADIUS_M - 1e-3, POND_CENTRE_Z)).toBeLessThan(1e-3);
    expect(pondGroundAt(POND_CENTRE_X + POND_FOOT_RADIUS_M + 1, POND_CENTRE_Z)).toBeNull();
  });

  it('the water lies in the basin: above the bed, below the rim, and its shoreline lies inside the rim', () => {
    expect(POND_WATER_METERS).toBeGreaterThan(-POND_DEPTH_METERS);
    expect(POND_WATER_METERS).toBeCloseTo(-2, 9);
    expect(POND_WATER_METERS).toBeLessThan(-0.6);
    expect(POND_WATER_RADIUS_M).toBeGreaterThan(0);
    expect(POND_WATER_RADIUS_M).toBeLessThan(POND_RIM_RADIUS_M);
  });

  it('the pond is expanded: its rim is at least 50 m out and its shoreline at least 40 m out', () => {
    expect(POND_RIM_RADIUS_M).toBeGreaterThanOrEqual(50);
    expect(POND_WATER_RADIUS_M).toBeGreaterThanOrEqual(40);
  });

  it('the shared ground at the centre is the bed', () => {
    expect(ground.heightAt(POND_CENTRE_X, POND_CENTRE_Z)).toBeCloseTo(-POND_DEPTH_METERS, 9);
  });
});

describe('pond: meshes', () => {
  const size = WORLD_STREAMING_CONFIG.chunkSizeMeters;
  const half = CITY_NODE_SPACING_METERS / 2;
  const owners: Array<{ kx: number; kz: number }> = [];
  for (let i = CITY_CELL_INDEX_MIN; i <= CITY_CELL_INDEX_MAX; i += 1) {
    for (let j = CITY_CELL_INDEX_MIN; j <= CITY_CELL_INDEX_MAX; j += 1) {
      const x0 = nodeX(i);
      const z0 = nodeZ(j);
      if (x0 > POND_CENTRE_X + POND_FOOT_RADIUS_M || x0 + CITY_NODE_SPACING_METERS < POND_CENTRE_X - POND_FOOT_RADIUS_M) continue;
      if (z0 > POND_CENTRE_Z + POND_FOOT_RADIUS_M || z0 + CITY_NODE_SPACING_METERS < POND_CENTRE_Z - POND_FOOT_RADIUS_M) continue;
      const owner = chunkOfPoint(x0 + half, z0 + half, size);
      if (!owners.some((o) => o.kx === owner.kx && o.kz === owner.kz)) owners.push(owner);
    }
  }

  it('the pond is built in the chunks that own its cells, and in no other', () => {
    expect(owners.length).toBeGreaterThan(0);
    const built = pondMeshesForChunk(owners[0]!.kx, owners[0]!.kz, ground);
    expect(built?.water).not.toBeNull();
    expect(pondMeshesForChunk(owners[0]!.kx + 50, owners[0]!.kz + 50, ground)).toBeNull();
  });

  it('the water is flat at the water level and inside the water radius', () => {
    for (const owner of owners) {
      const water = pondMeshesForChunk(owner.kx, owner.kz, ground)?.water;
      if (!water) continue;
      for (let v = 0; v < water.vertexCount; v += 1) {
        expect(water.positions[v * 3 + 1]).toBeCloseTo(POND_WATER_METERS, 4);
      }
      for (let t = 0; t < water.triangleCount; t += 1) {
        let cx = 0;
        let cz = 0;
        for (let k = 0; k < 3; k += 1) {
          const v = water.indices[t * 3 + k]!;
          cx += water.positions[v * 3]! / 3;
          cz += water.positions[v * 3 + 2]! / 3;
        }
        expect(distanceToPond(cx, cz)).toBeLessThan(POND_WATER_RADIUS_M + 1);
      }
    }
  });

  it('the bank stays within the footprint, from the bed up to the rim', () => {
    for (const owner of owners) {
      const bank = pondMeshesForChunk(owner.kx, owner.kz, ground)?.bank;
      if (!bank) continue;
      for (let v = 0; v < bank.vertexCount; v += 1) {
        const y = bank.positions[v * 3 + 1]!;
        expect(y).toBeGreaterThanOrEqual(-POND_DEPTH_METERS - EPS);
        expect(y).toBeLessThanOrEqual(1e-4);
      }
      for (let t = 0; t < bank.triangleCount; t += 1) {
        let cx = 0;
        let cz = 0;
        for (let k = 0; k < 3; k += 1) {
          const v = bank.indices[t * 3 + k]!;
          cx += bank.positions[v * 3]! / 3;
          cz += bank.positions[v * 3 + 2]! / 3;
        }
        expect(distanceToPond(cx, cz)).toBeLessThan(POND_FOOT_RADIUS_M + 8);
      }
    }
  });
});

describe('pond: scenery', () => {
  it('the street lamps on the highway past the pond stand on the ground', () => {
    const lamps = buildStreetLamps('H', POND_BLOCK_I, CITY_DIVISION3_HIGHWAY_ROW, ground);
    expect(lamps.length).toBeGreaterThan(0);
    for (const lamp of lamps) {
      expect(lamp.baseY, lamp.id).toBeCloseTo(ground.heightAt(lamp.x, lamp.z), 9);
    }
  });

  it('no tree or building stands inside the pond footprint', () => {
    const scenery = buildCityScenery(undefined, ground);
    const inside = (x: number, z: number) => distanceToPond(x, z) < POND_FOOT_RADIUS_M;
    expect(scenery.trees.filter((tree) => inside(tree.x, tree.z))).toEqual([]);
    const R = POND_FOOT_RADIUS_M;
    const overlapsSquare = (f: { x0: number; x1: number; z0: number; z1: number }) =>
      f.x0 < POND_CENTRE_X + R && f.x1 > POND_CENTRE_X - R && f.z0 < POND_CENTRE_Z + R && f.z1 > POND_CENTRE_Z - R;
    expect(scenery.buildings.filter((b) => overlapsSquare(b.footprint)).map((b) => b.id)).toEqual([]);
  });
});
