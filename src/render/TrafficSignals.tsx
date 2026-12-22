import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import type { SignalJunction } from '../traffic/trafficSignals';
import { baseOf } from '../navigation/navigationPath';
import { effectFeed } from './effectFeed';
import { trafficSignalFeed } from './trafficSignalFeed';
import { TrafficSignalRig } from './trafficSignalRig';

/**
 * Traffic signals and parked police at the main junctions. Drawn under SimRoot in simulation coordinates. The lights are
 * the same function the simulation reads, so what the player sees matches what a violation is judged against.
 */
export function TrafficSignals({ junctions, periodMeters }: { junctions: readonly SignalJunction[]; periodMeters: number | null }) {
  const rig = useMemo(() => new TrafficSignalRig(junctions, periodMeters), [junctions, periodMeters]);

  useEffect(() => () => rig.dispose(), [rig]);

  useFrame(() => {
    const period = periodMeters;
    rig.update(trafficSignalFeed.simSeconds, effectFeed.x, effectFeed.z, (value) => (period === null ? value : baseOf(value, period)));
  });

  return (
    <>
      {rig.objects.map((group, index) => (
        <primitive key={index} object={group} />
      ))}
    </>
  );
}
