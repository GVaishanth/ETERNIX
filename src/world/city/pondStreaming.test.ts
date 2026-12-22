/*
 * The pond is visible in play only if a streamed chunk that carries its bank and water is mounted while the car is near.
 * The car is placed 300 m west of the pond and the streamer settles; the mounted set must include a pond chunk.
 */
import { describe, expect, it } from 'vitest';
import { getWorldDefinition } from '../worlds';
import { createCityStreamingSet } from './cityChunks';
import { CITY_PROP_BLOCKS } from './cityProps';
import { POND_CENTRE_X, POND_CENTRE_Z } from './pondLayout';
import { contentKeyOf } from '../streaming/periodicChunks';
import { parseChunkKey } from '../streaming/chunkGrid';
import { hillsideGroundFor } from '../hillsideGround';
import { pondMeshesForChunk } from '../pondPatch';

describe('pond: a streamed chunk carries the pond when the car is near it', () => {
  const world = getWorldDefinition('loop');
  if (!world.network || !world.city) throw new Error('loop world has no city');
  const set = createCityStreamingSet(world.network, world.city.scenery, CITY_PROP_BLOCKS);
  const ground = hillsideGroundFor(world.network);

  it('with the car 300 m west of the pond, a mounted chunk has the pond bank and water', () => {
    const pose = { x: POND_CENTRE_X - 300, z: POND_CENTRE_Z, forward: { x: 1, z: 0 }, speedMps: 0 };
    for (let k = 0; k < 4; k += 1) {
      set.streamer.update(pose);
      for (const chunk of set.streamer.mountedChunks()) set.streamer.complete(chunk.key);
    }
    const pondChunks = set.streamer.mountedChunks().filter((chunk) => {
      const canonical = parseChunkKey(contentKeyOf(set.index.period, chunk.key));
      if (!canonical) return false;
      const meshes = pondMeshesForChunk(canonical.kx, canonical.kz, ground);
      return meshes !== null && meshes.bank !== null && meshes.water !== null;
    });
    expect(pondChunks.length).toBeGreaterThan(0);
  });
});
