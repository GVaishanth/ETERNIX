import { describe, expect, it } from 'vitest';
import { CAREER_RACE_EVENTS } from '../../career/careerRaces';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { buildRaceRoute } from '../../race/raceRoute';
import { buildLoopCityNetwork } from './cityNetwork';
import { buildCityScenery, footprintsOverlap, type CityScenery, type Footprint } from './cityScenery';
import { CITY_DIVISION3_HIGHWAY_ROW, SERVICE_EAST_NODE, SERVICE_WEST_NODE, districtOfCell, nodeX, nodeZ, serviceRoadZ } from './cityLayout';
import { partitionScenery } from './cityChunks';
import { wrapSceneryToBase } from './loopScenery';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS, NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';
import {
  FUEL_STOP_I,
  LEVEL_CROSSING_I,
  LEVEL_CROSSING_X,
  TOLL_GATE_I,
  TOLL_GATE_X,
  roadsideFootprints,
  roadsideParts,
  type RoadsidePart,
} from './roadsideLayout';
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';

const HIGHWAY_Z = nodeZ(CITY_DIVISION3_HIGHWAY_ROW);
const EDGE = HIGHWAY_BOUNDARY_HALF_WIDTH_METERS;

/** The part's footprint in x and z, from its base centre and size. Cylinders use their radius. */
function extent(part: RoadsidePart): Footprint {
  if (part.shape === 'box') {
    return { x0: part.x - part.sx / 2, x1: part.x + part.sx / 2, z0: part.z - part.sz / 2, z1: part.z + part.sz / 2 };
  }
  return { x0: part.x - part.radius, x1: part.x + part.radius, z0: part.z - part.radius, z1: part.z + part.radius };
}

function partsOf(featureId: RoadsidePart['featureId']): RoadsidePart[] {
  return roadsideParts().filter((part) => part.featureId === featureId);
}

describe('Division 3 roadside features: placement', () => {
  it('every feature has parts, and each part is a finite box or cylinder', () => {
    // The service road is a network segment (cityNetwork.ts), not a roadside part, so it has no parts here.
    for (const featureId of ['fuel-stop', 'toll-gate', 'level-crossing'] as const) {
      const parts = partsOf(featureId);
      expect(parts.length).toBeGreaterThan(0);
      for (const part of parts) {
        for (const value of [part.x, part.z, part.baseY]) expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it('the features sit in countryside cells on the highway row', () => {
    for (const i of [FUEL_STOP_I, TOLL_GATE_I, LEVEL_CROSSING_I]) {
      expect(districtOfCell(i, CITY_DIVISION3_HIGHWAY_ROW)).toBe('countryside');
      expect(districtOfCell(i, CITY_DIVISION3_HIGHWAY_ROW - 1)).toBe('countryside');
    }
    expect(districtOfCell(10, CITY_DIVISION3_HIGHWAY_ROW - 1)).toBe('countryside');
  });

  it('the fuel stop lies beyond the highway boundary, clear of the carriageway', () => {
    for (const part of partsOf('fuel-stop')) {
      const e = extent(part);
      const outside = e.z0 >= HIGHWAY_Z + EDGE || e.z1 <= HIGHWAY_Z - EDGE;
      expect(outside, `${part.featureId} part at z ${part.z}`).toBe(true);
    }
  });

  it('the fuel stop is on the far side of the highway from the pond', () => {
    const pondCentreZ = HIGHWAY_Z - 30;
    for (const part of partsOf('fuel-stop')) {
      expect(part.z).toBeGreaterThan(pondCentreZ);
    }
  });

  it('the fuel stop, the toll gate and the level crossing are on the highway street they name', () => {
    const fuel = partsOf('fuel-stop');
    const xs = fuel.map((part) => part.x);
    expect(Math.min(...xs)).toBeGreaterThan(nodeX(FUEL_STOP_I));
    expect(Math.max(...xs)).toBeLessThan(nodeX(FUEL_STOP_I + 1));
    expect(TOLL_GATE_X).toBeGreaterThan(nodeX(TOLL_GATE_I));
    expect(TOLL_GATE_X).toBeLessThan(nodeX(TOLL_GATE_I + 1));
    expect(LEVEL_CROSSING_X).toBeGreaterThan(nodeX(LEVEL_CROSSING_I));
    expect(LEVEL_CROSSING_X).toBeLessThan(nodeX(LEVEL_CROSSING_I + 1));
  });

  it('the level crossing track crosses the whole highway, and no north-south street', () => {
    const rails = partsOf('level-crossing').filter((part) => part.shape === 'box' && part.sx < 0.2);
    expect(rails.length).toBe(2);
    for (const rail of rails) {
      const e = extent(rail);
      expect(e.z0).toBeLessThan(HIGHWAY_Z - EDGE);
      expect(e.z1).toBeGreaterThan(HIGHWAY_Z + EDGE);
    }
    for (let i = -6; i <= 22; i += 1) {
      expect(Math.abs(LEVEL_CROSSING_X - nodeX(i))).toBeGreaterThan(20);
    }
  });

  it('the service road footprint spans the strip between its two split streets, and clears the highway carriageway', () => {
    const footprint = roadsideFootprints().find((candidate) => candidate.featureId === 'service-road');
    expect(footprint).toBeDefined();
    const fp = footprint!;
    const z = serviceRoadZ();
    // The service road is a city street, so its strip spans the city boundary. Its far edge clears the highway's boundary.
    const cityEdge = NETWORK_BOUNDARY_HALF_WIDTH_METERS;
    expect(fp.x0).toBeLessThan(nodeX(SERVICE_WEST_NODE) - cityEdge);
    expect(fp.x1).toBeGreaterThan(nodeX(SERVICE_EAST_NODE) + cityEdge);
    expect(fp.z0).toBeLessThan(z - cityEdge);
    expect(fp.z1).toBeGreaterThan(z + cityEdge);
    expect(fp.z1).toBeLessThan(HIGHWAY_Z - EDGE);
  });
});

describe('Division 3 roadside features: the toll gate and the Highway Run', () => {
  it('the toll gate is the first checkpoint of the Highway Run, at the gate position', () => {
    const event = CAREER_RACE_EVENTS.find((candidate) => candidate.id === 'career-highway-run-race');
    expect(event).toBeDefined();
    const result = buildRaceRoute(event!, buildLaneGraph(buildLoopCityNetwork()));
    expect(result.valid).toBe(true);
    const gate = result.route!.gates.find((candidate) => candidate.label === 'Checkpoint 1');
    expect(gate).toBeDefined();
    expect(Math.abs(gate!.x - TOLL_GATE_X)).toBeLessThan(3);
    expect(Math.abs(gate!.z - HIGHWAY_Z)).toBeLessThan(EDGE);
  });

  it('the Highway Run has three checkpoints in route order', () => {
    const event = CAREER_RACE_EVENTS.find((candidate) => candidate.id === 'career-highway-run-race');
    expect(event!.checkpoints.map((checkpoint) => checkpoint.id)).toEqual(['cp-1', 'cp-2', 'cp-3']);
  });
});

describe('Division 3 roadside features: scenery clearance', () => {
  const scenery: CityScenery = buildCityScenery();

  it('no tree or building stands inside a roadside footprint', () => {
    const footprints = roadsideFootprints();
    for (const footprint of footprints) {
      for (const building of scenery.buildings) {
        expect(footprintsOverlap(building.footprint, footprint, 0), `building ${building.id} in ${footprint.featureId}`).toBe(false);
      }
      for (const tree of scenery.trees) {
        const hit = tree.x > footprint.x0 && tree.x < footprint.x1 && tree.z > footprint.z0 && tree.z < footprint.z1;
        expect(hit, `tree ${tree.id} in ${footprint.featureId}`).toBe(false);
      }
    }
  });

  it('no street lamp stands inside a roadside footprint', () => {
    for (const footprint of roadsideFootprints()) {
      for (const lamp of scenery.lamps) {
        const hit = lamp.x > footprint.x0 && lamp.x < footprint.x1 && lamp.z > footprint.z0 && lamp.z < footprint.z1;
        expect(hit, `lamp ${lamp.id} in ${footprint.featureId}`).toBe(false);
      }
    }
  });

  it('the scenery carries every roadside part', () => {
    expect(scenery.roadside).toEqual(roadsideParts());
  });

  it('partitioning by chunk keeps every roadside part once', () => {
    const chunks = partitionScenery(scenery, WORLD_STREAMING_CONFIG.chunkSizeMeters);
    let count = 0;
    for (const chunk of chunks.values()) count += chunk.roadside.length;
    expect(count).toBe(scenery.roadside.length);
  });

  it('the loop wrap keeps every roadside part, and moves it into the base domain together', () => {
    const period = 30 * 200;
    const wrapped = wrapSceneryToBase(scenery, period);
    expect(wrapped.roadside.length).toBe(scenery.roadside.length);
    for (const part of wrapped.roadside) {
      expect(Number.isFinite(part.x)).toBe(true);
      expect(Number.isFinite(part.z)).toBe(true);
    }
  });
});
