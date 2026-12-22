/*
 * Cars on different levels do not touch. The mountain road above the tunnel shares its plan footprint with the tunnel, so a
 * car on the deck and a car in the tunnel have overlapping boxes at about 18 m apart in height. The 2D test alone would
 * report them as touching; the level gate (TRAFFIC_CONFIG.collision.levelSeparationMeters) keeps them apart.
 */
import { describe, expect, it } from 'vitest';
import { TRAFFIC_CONFIG } from '../config/trafficConfig';
import { groundBoxFromPose } from '../simulation/obb';
import { SpatialHash } from '../simulation/spatialHash';
import { atSameLevel, findPlayerContact, findTrafficPairs, type TrafficPair } from './trafficCollision';
import type { TrafficVehicle } from './trafficVehicle';
import { findTrafficType, trafficDimensions } from './trafficTypes';

const TYPE = 'sedan';

/** A traffic car at (x, y, z) heading north, as the collision code reads it. Only the fields it uses are set. */
function car(id: number, x: number, y: number, z: number): TrafficVehicle {
  return { id, active: true, typeId: TYPE, x, y, z, heading: 0 } as unknown as TrafficVehicle;
}

function boxOf(vehicle: TrafficVehicle) {
  const dims = trafficDimensions(findTrafficType(TYPE));
  return groundBoxFromPose(vehicle.x, vehicle.z, vehicle.heading, dims.rearMeters, dims.noseMeters, dims.halfWidthMeters);
}

function setup(vehicles: TrafficVehicle[]) {
  const boxes = vehicles.map(boxOf);
  const hash = new SpatialHash(TRAFFIC_CONFIG.collision.hashCellMeters);
  for (const v of vehicles) hash.insert(v.id, v.x, v.z);
  return { boxes, hash };
}

describe('traffic levels: a car on another level does not touch', () => {
  it('atSameLevel: within the separation is the same level, beyond it is not, and a missing height counts as the same level', () => {
    const sep = TRAFFIC_CONFIG.collision.levelSeparationMeters;
    expect(atSameLevel(0, 0)).toBe(true);
    expect(atSameLevel(0, sep)).toBe(true);
    expect(atSameLevel(0, sep + 0.5)).toBe(false);
    expect(atSameLevel(0, 27)).toBe(false);
    expect(atSameLevel(undefined, 27)).toBe(true);
    expect(atSameLevel(0, undefined)).toBe(true);
  });

  it('two cars at the same plan point on different levels are not a pair; on the same level they are', () => {
    const out: TrafficPair[] = [];
    const scratch: number[] = [];

    const high = [car(0, 1000, 0, 800), car(1, 1000, 27, 800)];
    const highSetup = setup(high);
    findTrafficPairs(high, highSetup.boxes, highSetup.hash, out, scratch, null);
    expect(out.length, 'tunnel car and deck car').toBe(0);

    const flat = [car(0, 1000, 0, 800), car(1, 1000, 0, 800)];
    const flatSetup = setup(flat);
    findTrafficPairs(flat, flatSetup.boxes, flatSetup.hash, out, scratch, null);
    expect(out.length, 'two cars on one level').toBe(1);
  });

  it('a player on the deck is not in contact with a car in the tunnel below it, but is with a car on the deck', () => {
    const scratch: number[] = [];
    const vehicles = [car(0, 1000, 0, 800), car(1, 1000, 27, 800)];
    const { boxes, hash } = setup(vehicles);
    const player = boxOf(car(9, 1000, 27, 800));
    const contact = findPlayerContact(vehicles, boxes, player, hash, scratch, null, 27);
    expect(contact?.vehicle.id, 'the car on the deck is in contact').toBe(1);
    const below = findPlayerContact(vehicles, boxes, boxOf(car(9, 1000, 0, 800)), hash, scratch, null, 0);
    expect(below?.vehicle.id, 'the car in the tunnel is in contact with a player on the floor').toBe(0);
    const wrongLevel = findPlayerContact([car(0, 1000, 0, 800)], [boxOf(car(0, 1000, 0, 800))], player, hash, scratch, null, 27);
    expect(wrongLevel, 'a player on the deck does not touch the floor car').toBeNull();
  });
});
