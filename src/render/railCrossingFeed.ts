import type { RailCrossingRigFeed } from './railCrossingRig';

/**
 * The level crossing's presentation feed, written once per frame by the render loop from the simulation's clock. Plain
 * values, so the crossing's meshes read it without React work. Only the simulated time is needed: the schedule is a
 * function of time (simulation/railCrossing.ts).
 */
export const railCrossingFeed: RailCrossingRigFeed = {
  simSeconds: 0,
};
