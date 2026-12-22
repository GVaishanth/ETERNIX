/*
 * The eight ponds, the industrial block, the four residential communities, and the seeded farm selection. The pond
 * test (pond.test.ts) checks the original pond in detail; this file checks every site and every new district.
 */
import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { buildLoopCityNetwork } from './cityNetwork';
import {
  CITY_CELL_INDEX_MAX,
  CITY_CELL_INDEX_MIN,
  HILLSIDE_FIRST_NODE,
  HILLSIDE_PEAK_ROW,
  HILLSIDE_WIDTH_CELLS,
  districtOfCell,
  nodeX,
  nodeZ,
} from './cityLayout';
import { POND_BLOCKS, POND_BLOCK_I, POND_BLOCK_J, POND_DEPTH_METERS, POND_FOOT_RADIUS_M, POND_SITES, pondGroundAt, pondSiteAt } from './pondLayout';
import { fieldOrigins } from './farmLayout';

const network = buildLoopCityNetwork();
const graph = buildLaneGraph(network);

describe('ponds: every site', () => {
  it('there are eight ponds, and the first is the original Division 3 pond', () => {
    expect(POND_SITES).toHaveLength(8);
    expect(POND_BLOCKS[0]).toEqual({ i: POND_BLOCK_I, j: POND_BLOCK_J });
  });

  it('each pond sits in the countryside', () => {
    for (const { i, j } of POND_BLOCKS) expect(districtOfCell(i, j), `block ${i},${j}`).toBe('countryside');
  });

  it('no street or junction comes within the footprint of any pond (plus 5 m)', () => {
    // One assertion over all points: a per-point expect is too slow across every lane.
    const closest: string[] = [];
    for (const lane of graph.lanes) {
      for (const p of lane.points) {
        for (const site of POND_SITES) {
          if (Math.hypot(p.x - site.x, p.z - site.z) <= POND_FOOT_RADIUS_M + 5) closest.push(`${lane.id} near pond ${site.i},${site.j}`);
        }
      }
    }
    expect(closest.slice(0, 5)).toEqual([]);
  }, 60_000);

  it('the footprints do not overlap each other', () => {
    for (let a = 0; a < POND_SITES.length; a += 1) {
      for (let b = a + 1; b < POND_SITES.length; b += 1) {
        const pa = POND_SITES[a]!;
        const pb = POND_SITES[b]!;
        expect(Math.hypot(pa.x - pb.x, pa.z - pb.z)).toBeGreaterThan(2 * POND_FOOT_RADIUS_M + 10);
      }
    }
  });

  it('no pond touches the mountain: the blocks around it are not hillside', () => {
    for (const site of POND_SITES) {
      for (let di = -1; di <= 1; di += 1) {
        for (let dj = -1; dj <= 1; dj += 1) {
          const i = site.i + di;
          const j = site.j + dj;
          if (i < CITY_CELL_INDEX_MIN || i > CITY_CELL_INDEX_MAX || j < CITY_CELL_INDEX_MIN || j > CITY_CELL_INDEX_MAX) continue;
          expect(districtOfCell(i, j), `cell ${i},${j} next to pond ${site.i},${site.j}`).not.toBe('hillside');
        }
      }
    }
  });

  it('keeps every pond at least 10 m beyond the edge of every farm field, so no field is cut', () => {
    const fields = fieldOrigins();
    expect(fields.length).toBeGreaterThan(0);
    for (const site of POND_SITES) {
      for (const origin of fields) {
        const x0 = nodeX(origin.i0);
        const x1 = nodeX(origin.i0 + 2);
        const z0 = nodeZ(origin.j0);
        const z1 = nodeZ(origin.j0 + 2);
        const nearestX = Math.min(Math.max(site.x, x0), x1);
        const nearestZ = Math.min(Math.max(site.z, z0), z1);
        const gap = Math.hypot(site.x - nearestX, site.z - nearestZ);
        expect(gap, `field ${origin.i0},${origin.j0} and pond ${site.i},${site.j}`).toBeGreaterThanOrEqual(POND_FOOT_RADIUS_M + 10);
      }
    }
  });

  it('the ground dips to the bed at each pond centre, and pondSiteAt finds that pond', () => {
    for (const site of POND_SITES) {
      expect(pondGroundAt(site.x, site.z)).toBeCloseTo(-POND_DEPTH_METERS, 6);
      expect(pondSiteAt(site.x, site.z)).toBe(site);
    }
  });
});

describe('districts: the industrial block and the residential communities', () => {
  const peakColumn = HILLSIDE_FIRST_NODE + HILLSIDE_WIDTH_CELLS / 2;

  it('the industrial block starts 8 rows north of the mountain peak cell, and is 2 x 2 cells', () => {
    expect(districtOfCell(peakColumn, HILLSIDE_PEAK_ROW)).toBe('hillside');
    const top = HILLSIDE_PEAK_ROW + 8;
    for (const [i, j] of [[peakColumn, top], [peakColumn + 1, top], [peakColumn, top + 1], [peakColumn + 1, top + 1]]) {
      expect(districtOfCell(i!, j!), `cell ${i},${j}`).toBe('industrial');
    }
    // The cell just south of the block is the mountain's northern edge, and the cell north of it is countryside.
    expect(districtOfCell(peakColumn, top - 1)).toBe('hillside');
    expect(districtOfCell(peakColumn, top + 2)).toBe('countryside');
  });

  it('there are four residential communities, each a 2 x 2 block', () => {
    const communities = [[-6, 18], [20, 18], [-6, 22], [14, 18]];
    for (const [i0, j0] of communities) {
      for (let di = 0; di < 2; di += 1) {
        for (let dj = 0; dj < 2; dj += 1) {
          expect(districtOfCell(i0! + di, j0! + dj), `community ${i0},${j0}`).toBe('residential');
        }
      }
    }
  });
});

describe('farms: a seeded choice of barns and hay fields', () => {
  it('gives the same blocks on every call', () => {
    const first = fieldOrigins().map((o) => `${o.i0},${o.j0}`).join(' ');
    const second = fieldOrigins().map((o) => `${o.i0},${o.j0}`).join(' ');
    expect(second).toBe(first);
  });
});
