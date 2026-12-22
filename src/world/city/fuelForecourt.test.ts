import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../../traffic/laneGraph';
import { buildRoadBoundary, signedDistance } from '../../simulation/roadBoundary';
import { buildCityNetwork, buildLoopCityNetwork } from './cityNetwork';
import { fuelForecourtLayout } from './roadsideLayout';
import { NETWORK_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';

/*
 * The fuel forecourt (roadsideLayout.ts, cityNetwork.ts): a drivable dead-end spur from the highway at the fuel stop. The
 * car drives in from the highway onto the forecourt, and no traffic, police or race lane runs onto it.
 */

const FORECOURT_ID = 'S-fuel';

describe('fuel forecourt', () => {
  for (const [name, build] of [['finite city', buildCityNetwork], ['loop city', buildLoopCityNetwork]] as const) {
    describe(`on the ${name}`, () => {
      const network = build();
      const forecourt = fuelForecourtLayout();

      it('is a dead-end spur with both ends terminal and no connection to any junction', () => {
        const segment = network.segments.find((item) => item.id === FORECOURT_ID);
        expect(segment).toBeDefined();
        expect(segment?.roadType).toBe('spur');
        expect(segment?.ports.filter((port) => port.terminal).length).toBe(2);
        expect(network.connections.some((c) => c.a.segmentId === FORECOURT_ID || c.b.segmentId === FORECOURT_ID)).toBe(false);
      });

      it('has no lanes, so traffic, police and race routes never run onto it', () => {
        const graph = buildLaneGraph(network);
        expect(graph.lanes.some((lane) => lane.ownerId === FORECOURT_ID)).toBe(false);
      });

      it('is drivable from the highway: the boundary is open on the highway centreline and reaches past the carriageway', () => {
        const boundary = buildRoadBoundary(network);
        const onHighway = signedDistance(boundary, forecourt.x, forecourt.z).distance;
        const onForecourt = signedDistance(boundary, forecourt.x, forecourt.z + NETWORK_BOUNDARY_HALF_WIDTH_METERS + 10).distance;
        expect(onHighway).toBeLessThan(0);
        expect(onForecourt).toBeLessThan(0);
        // Beyond the forecourt's far end the ground is outside the road.
        const beyond = signedDistance(boundary, forecourt.x, forecourt.z + forecourt.lengthMeters + 5).distance;
        expect(beyond).toBeGreaterThan(0);
      });
    });
  }
});
