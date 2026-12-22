import { describe, expect, it } from 'vitest';
import { buildRoadBoundary, signedDistance } from '../../simulation/roadBoundary';
import { WORLD_WRAP_CONFIG } from '../../config/worldWrapConfig';
import { buildCityNetwork, buildLoopCityNetwork } from './cityNetwork';
import { buildCityScenery, type CityScenery, type Footprint } from './cityScenery';
import {
  CITY_CELL_INDEX_MAX,
  CITY_CELL_INDEX_MIN,
  CITY_DIVISION3_HIGHWAY_ROW,
  CITY_HIGHWAY_COLUMN,
  CITY_HIGHWAY_ROW,
  districtOfCell,
} from './cityLayout';
import {
  BARN_DEPTH_M,
  BARN_SETBACK_M,
  BARN_WIDTH_M,
  barnFootprint,
  fieldAccessBandHalfM,
  fieldAccessEndZ,
  fieldCentre,
  fieldHayRect,
  fieldOfCell,
  fieldOrigins,
  isFarmAccessStreet,
  isFieldBlockedStreet,
} from './farmLayout';
import { POND_CENTRE_X, POND_CENTRE_Z, POND_FOOT_RADIUS_M } from './pondLayout';
import { buildLoopScenery } from './loopScenery';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { validateCityNetwork } from './cityValidation';

/*
 * Farm fields (Division 3 growth). A field is four countryside cells with a barn in the middle. Only one street reaches
 * the barn: a dirt access road from the field's north edge. The rest of the field's streets are not built.
 */

const PERIOD = WORLD_WRAP_CONFIG.periodNodes * WORLD_WRAP_CONFIG.nodeSpacingMeters;

function inside(f: Footprint, x: number, z: number): boolean {
  return x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1;
}

describe('farm fields: where they may be', () => {
  const origins = fieldOrigins();

  it('places fields on even node indices, so each one lies in a single 400 m chunk', () => {
    expect(origins.length).toBeGreaterThan(0);
    for (const { i0, j0 } of origins) {
      expect(Math.abs(i0) % 2, `i0 of ${i0},${j0}`).toBe(0);
      expect(Math.abs(j0) % 2, `j0 of ${i0},${j0}`).toBe(0);
    }
  });

  it('puts every field in countryside: all four of its cells are countryside, and none is residential, core, or hillside', () => {
    for (const { i0, j0 } of origins) {
      for (const j of [j0, j0 + 1]) {
        for (const i of [i0, i0 + 1]) {
          expect(i >= CITY_CELL_INDEX_MIN && i <= CITY_CELL_INDEX_MAX, `cell ${i},${j}`).toBe(true);
          expect(districtOfCell(i, j), `cell ${i},${j}`).toBe('countryside');
        }
      }
    }
  });

  it('keeps every highway out of every field', () => {
    for (const { i0, j0 } of origins) {
      for (let i = i0; i <= i0 + 2; i += 1) expect(i, `column in field ${i0},${j0}`).not.toBe(CITY_HIGHWAY_COLUMN);
      for (let j = j0; j <= j0 + 2; j += 1) {
        expect(j, `row in field ${i0},${j0}`).not.toBe(CITY_HIGHWAY_ROW);
        expect(j, `row in field ${i0},${j0}`).not.toBe(CITY_DIVISION3_HIGHWAY_ROW);
      }
    }
  });

  it('keeps the pond footprint clear of every field', () => {
    for (const { i0, j0 } of origins) {
      const f = fieldHayRect({ i0, j0 });
      const nearestX = Math.min(Math.max(POND_CENTRE_X, f.x0), f.x1);
      const nearestZ = Math.min(Math.max(POND_CENTRE_Z, f.z0), f.z1);
      expect(Math.hypot(POND_CENTRE_X - nearestX, POND_CENTRE_Z - nearestZ), `field ${i0},${j0}`).toBeGreaterThan(POND_FOOT_RADIUS_M);
    }
  });

  it('assigns each of its four cells to exactly one field', () => {
    for (const { i0, j0 } of origins) {
      for (const j of [j0, j0 + 1]) {
        for (const i of [i0, i0 + 1]) {
          expect(fieldOfCell(i, j), `cell ${i},${j}`).toEqual({ i0, j0 });
        }
      }
    }
  });
});

describe('farm fields: the streets', () => {
  const origins = fieldOrigins();
  const network = buildCityNetwork();

  it('does not build the three streets that close each field, and builds the access road', () => {
    for (const origin of origins) {
      const { i0, j0 } = origin;
      expect(isFieldBlockedStreet('H', i0, j0 + 1)).toBe(true);
      expect(isFieldBlockedStreet('H', i0 + 1, j0 + 1)).toBe(true);
      expect(isFieldBlockedStreet('V', i0 + 1, j0)).toBe(true);
      expect(isFarmAccessStreet('V', i0 + 1, j0 + 1)).toBe(true);
      for (const id of [`H-${i0}-${j0 + 1}`, `H-${i0 + 1}-${j0 + 1}`, `V-${i0 + 1}-${j0}`]) {
        expect(network.segments.some((segment) => segment.id === id), id).toBe(false);
      }
      expect(network.segments.some((segment) => segment.id === `V-${i0 + 1}-${j0 + 1}`), 'access road').toBe(true);
    }
  });

  it('builds no junction at a field middle node: the barn is at the dead end of the access road', () => {
    for (const { i0, j0 } of origins) {
      expect(network.segments.some((segment) => segment.id === `J-${i0 + 1}-${j0 + 1}`)).toBe(false);
    }
  });

  it('makes the access road dirt, with a terminal dead end at the barn and a junction at its far end', () => {
    for (const origin of origins) {
      const id = `V-${origin.i0 + 1}-${origin.j0 + 1}`;
      const road = network.segments.find((segment) => segment.id === id);
      expect(road?.surface, id).toBe('dirt');
      const start = road?.ports.find((port) => port.id === 'start');
      const end = road?.ports.find((port) => port.id === 'end');
      expect(start?.terminal, `${id} start`).toBe(true);
      expect(end?.terminal, `${id} end`).toBe(false);
      expect(network.connections.some((connection) => connection.id === `C-${id}-start`), `${id} start connection`).toBe(false);
      expect(network.connections.some((connection) => connection.id === `C-${id}-end`), `${id} end connection`).toBe(true);
    }
  });

  it('passes the connection and the loop validators: the access roads are spurs, with no lanes to exempt', () => {
    const report = validateCityNetwork(network);
    expect(report.issues.map((issue) => issue.message)).toEqual([]);
    expect(report.valid).toBe(true);
    expect(report.deadEndLaneCount).toBe(0);
  });

  it('keeps traffic, race opponents, and police off the access roads: no lane is built on them, and no lane leads into them', () => {
    const graph = buildLaneGraph(network);
    for (const origin of origins) {
      const id = `V-${origin.i0 + 1}-${origin.j0 + 1}`;
      expect(graph.lanes.filter((item) => item.ownerId === id).length, id).toBe(0);
      for (const lane of graph.lanes) {
        expect(lane.successorIds.some((successor) => successor.startsWith(`${id}:`)), `${lane.id} -> ${id}`).toBe(false);
      }
    }
  });

  it('keeps every lane out of the barns: no lane sample lies in a barn footprint (with a 2 m margin)', () => {
    const graph = buildLaneGraph(network);
    for (const origin of origins) {
      const b = barnFootprint(origin);
      for (const lane of graph.lanes) {
        const inside = lane.points.some((p) => p.x >= b.x0 - 2 && p.x <= b.x1 + 2 && p.z >= b.z0 - 2 && p.z <= b.z1 + 2);
        expect(inside, `${lane.id} near the barn at ${origin.i0},${origin.j0}`).toBe(false);
      }
    }
  });

  it('gives the loop the same dead-end access roads, and it still validates', () => {
    const loop = buildLoopCityNetwork();
    for (const origin of origins) {
      const id = `V-${origin.i0 + 1}-${origin.j0 + 1}`;
      expect(loop.segments.some((segment) => segment.id === id), id).toBe(true);
    }
    expect(validateCityNetwork(loop).valid).toBe(true);
  });
});

describe('farm fields: the barn and the hay', () => {
  const origins = fieldOrigins();
  const scenery: CityScenery = buildCityScenery();
  const network = buildCityNetwork();
  const boundary = buildRoadBoundary(network);

  it('places one barn per field, in the field, with its north wall where the access road ends', () => {
    const barns = scenery.buildings.filter((building) => building.kind === 'barn');
    expect(barns).toHaveLength(origins.length);
    for (const origin of origins) {
      const f = barnFootprint(origin);
      expect(f.x1 - f.x0).toBeCloseTo(BARN_WIDTH_M, 6);
      expect(f.z1 - f.z0).toBeCloseTo(BARN_DEPTH_M, 6);
      // The north wall stands just south of the access road's terminal end, so the road never runs into the barn.
      expect(f.z1 - fieldAccessEndZ(origin)).toBeCloseTo(-BARN_SETBACK_M, 6);
      const c = fieldCentre(origin);
      expect(inside(f, c.x, c.z)).toBe(true);
      expect(barns.some((barn) => barn.footprint.x0 === f.x0 && barn.footprint.z0 === f.z0)).toBe(true);
    }
  });

  it('keeps every barn off the drivable road', () => {
    for (const origin of origins) {
      const f = barnFootprint(origin);
      let min = Infinity;
      for (let x = f.x0; x <= f.x1; x += 0.5) {
        for (let z = f.z0; z <= f.z1; z += 0.5) min = Math.min(min, signedDistance(boundary, x, z).distance);
      }
      expect(min, `barn of field ${origin.i0},${origin.j0}`).toBeGreaterThanOrEqual(0);
    }
  });

  it('leaves no house, shed, or tree in any field cell except its barn', () => {
    for (const origin of origins) {
      const hay = fieldHayRect(origin);
      const others = scenery.buildings.filter((building) => building.kind !== 'barn' && inside(hay, (building.footprint.x0 + building.footprint.x1) / 2, (building.footprint.z0 + building.footprint.z1) / 2));
      expect(others.map((building) => building.id), `buildings in field ${origin.i0},${origin.j0}`).toEqual([]);
      const trees = scenery.trees.filter((tree) => inside(hay, tree.x, tree.z));
      expect(trees.map((tree) => tree.id), `trees in field ${origin.i0},${origin.j0}`).toEqual([]);
    }
  });

  it('keeps the hay out of the access road band, and inside the field', () => {
    for (const origin of origins) {
      const hay = fieldHayRect(origin);
      const c = fieldCentre(origin);
      const band = fieldAccessBandHalfM();
      expect(c.x - band > hay.x0 && c.x + band < hay.x1, `band of field ${origin.i0},${origin.j0}`).toBe(true);
      expect(hay.x1 - hay.x0).toBeGreaterThan(0);
    }
  });

  it('gives each field a record in the scenery, with its access band', () => {
    expect(scenery.fields).toHaveLength(origins.length);
    for (const field of scenery.fields) {
      expect(field.accessBandHalfM).toBeCloseTo(fieldAccessBandHalfM(), 6);
    }
  });

  it('builds no street lamp on a closed field street or on the dirt access road, and keeps the field edge streets lit', () => {
    const lampedStreets = new Set(scenery.lamps.map((lamp) => lamp.id.replace(/^L-/, '').replace(/-\d+-[nsew]$/, '')));
    for (const origin of origins) {
      const { i0, j0 } = origin;
      const closed = [`H-${i0}-${j0 + 1}`, `H-${i0 + 1}-${j0 + 1}`, `V-${i0 + 1}-${j0}`, `V-${i0 + 1}-${j0 + 1}`];
      for (const id of closed) expect(lampedStreets.has(id), `lamps on ${id}`).toBe(false);
      // The field's edge streets are real roads and keep their lamps.
      expect(lampedStreets.has(`H-${i0}-${j0}`), `edge street H-${i0}-${j0}`).toBe(true);
    }
  });

  it('wraps fields with the loop: the loop scenery keeps one field per origin', () => {
    const loop = buildLoopScenery(PERIOD);
    expect(loop.fields).toHaveLength(origins.length);
  });
});
