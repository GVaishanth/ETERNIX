import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import type { TollGateLayout } from '../world/city/tollGate';
import { effectFeed } from './effectFeed';
import { tollGateFeed } from './tollGateFeed';
import { TollGateRig } from './tollGateRig';

/**
 * Toll gates on the mountain road. Each gate is a pair of posts and a striped arm across the road. The arm stands until
 * the car drives through it, then snaps up in two halves. Drawn under SimRoot in simulation coordinates, as the tire
 * smoke is. The break and the slowdown are decided in the simulation (simulation/tollGates.ts).
 */
export function TollGates({ layouts, periodMeters }: { layouts: readonly TollGateLayout[]; periodMeters: number }) {
  const rig = useMemo(() => new TollGateRig(layouts, periodMeters), [layouts, periodMeters]);

  useEffect(() => () => rig.dispose(), [rig]);

  useFrame(() => {
    rig.update(tollGateFeed, effectFeed.x, effectFeed.z);
  });

  return (
    <>
      {rig.objects.map((group) => (
        <primitive key={group.name} object={group} />
      ))}
    </>
  );
}
