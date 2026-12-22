import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import type { RailCrossingLayout } from '../simulation/railCrossing';
import { effectFeed } from './effectFeed';
import { railCrossingFeed } from './railCrossingFeed';
import { RailCrossingRig } from './railCrossingRig';

/**
 * The level crossing on the highway: barrier arms, flashing warning lights, and the train. Drawn under SimRoot in
 * simulation coordinates, as the toll gates are. The schedule and the blocking are decided in the simulation.
 */
export function RailCrossing({ layout, periodMeters }: { layout: RailCrossingLayout; periodMeters: number }) {
  const rig = useMemo(() => new RailCrossingRig(layout, periodMeters), [layout, periodMeters]);

  useEffect(() => () => rig.dispose(), [rig]);

  useFrame(() => {
    rig.update(railCrossingFeed, effectFeed.x, effectFeed.z);
  });

  return (
    <>
      {rig.objects.map((group, index) => (
        <primitive key={index} object={group} />
      ))}
    </>
  );
}
