import type { TollGateLayout } from '../world/city/tollGate';
import { CITY_NODE_SPACING_METERS } from '../world/city/cityLayout';

/**
 * Speed kept by the car when it drives through a toll gate: 0.9 keeps 90 percent of its speed. It is applied once, on the
 * step the car crosses a standing gate, and that crossing breaks only that gate. The car's steering and the vehicle model
 * are not changed.
 */
export const TOLL_GATE_SLOWDOWN_FACTOR = 0.9;

/**
 * Distance from the car to a broken gate at which that gate repairs itself, metres. Five city blocks (a block is one node
 * spacing). Once the car is this far from it, the gate stands again and the next crossing breaks it.
 */
export const TOLL_GATE_REPAIR_DISTANCE_METERS = 5 * CITY_NODE_SPACING_METERS;

/**
 * How far past the road edge a crossing still counts, metres. It covers the car's own width: a car that touches the
 * gate arm at the shoulder breaks it too.
 */
const LATERAL_MARGIN_METERS = 1.5;

/** Largest distance along the road at which a step counts as a crossing, metres. Guards against a wrap at the far image. */
const CROSSING_REACH_METERS = 5;

export interface TollGateState {
  id: string;
  /** Simulation time of the break, seconds. Null while the gate is standing. */
  brokenAtSeconds: number | null;
}

/**
 * A period too large for any car to reach the far image, used for a finite world (it has no wrap). The offset is then
 * the plain distance.
 */
export const FINITE_WORLD_WRAP_PERIOD_METERS = 1e9;

/** Shortest signed offset on a torus of the given period. */
export function wrapOffset(delta: number, period: number): number {
  return delta - period * Math.round(delta / period);
}

/**
 * Toll gates on the looping world. The runtime sees only the car's path: a gate breaks when the car drives across its
 * own line, and only that gate. Each gate repairs on its own once the car is five blocks away from it. It owns no
 * rendering. The render feed reads its state.
 */
export class TollGates {
  private readonly layouts: readonly TollGateLayout[];
  private readonly period: number;
  private readonly brokenAt: Array<number | null>;

  constructor(layouts: readonly TollGateLayout[], periodMeters: number) {
    this.layouts = layouts;
    this.period = periodMeters;
    this.brokenAt = layouts.map(() => null);
  }

  /**
   * Checks one fixed step of the car, from its previous rear-axle position to its new one. A gate the car drives across
   * breaks (only that gate), and the car is slowed once on that step. A gate that is broken repairs when the car is
   * TOLL_GATE_REPAIR_DISTANCE_METERS or more from it. Returns the factor for the car's speed for this step:
   * TOLL_GATE_SLOWDOWN_FACTOR on a step that breaks a gate, and 1 otherwise.
   */
  step(prevX: number, prevZ: number, nextX: number, nextZ: number, nowSeconds: number): number {
    for (let g = 0; g < this.layouts.length; g += 1) {
      if (this.brokenAt[g] !== null && this.distanceToGate(g, nextX, nextZ) >= TOLL_GATE_REPAIR_DISTANCE_METERS) {
        this.brokenAt[g] = null;
      }
    }
    let factor = 1;
    for (let g = 0; g < this.layouts.length; g += 1) {
      if (this.brokenAt[g] !== null) continue;
      const gate = this.layouts[g];
      if (!gate) continue;
      const before = wrapOffset(prevX - gate.x, this.period);
      const after = wrapOffset(nextX - gate.x, this.period);
      // Both ends of the step must be within the road, plus the margin: the car is across the road for the whole step.
      const withinBefore = Math.abs(wrapOffset(prevZ - gate.z, this.period)) <= gate.halfWidthMeters + LATERAL_MARGIN_METERS;
      const withinAfter = Math.abs(wrapOffset(nextZ - gate.z, this.period)) <= gate.halfWidthMeters + LATERAL_MARGIN_METERS;
      const crossed = (before < 0) !== (after < 0);
      const near = Math.abs(before) <= CROSSING_REACH_METERS && Math.abs(after) <= CROSSING_REACH_METERS;
      if (withinBefore && withinAfter && crossed && near) {
        this.brokenAt[g] = nowSeconds;
        factor = TOLL_GATE_SLOWDOWN_FACTOR;
      }
    }
    return factor;
  }

  /** Distance from a point to gate g, on the looping world, metres. */
  private distanceToGate(g: number, x: number, z: number): number {
    const gate = this.layouts[g];
    if (!gate) return Infinity;
    const dx = wrapOffset(x - gate.x, this.period);
    const dz = wrapOffset(z - gate.z, this.period);
    return Math.hypot(dx, dz);
  }

  /** Current state of every gate, in layout order. */
  states(): TollGateState[] {
    return this.layouts.map((gate, g) => ({ id: gate.id, brokenAtSeconds: this.brokenAt[g] ?? null }));
  }

  /** Gate layouts this runtime was built from. */
  get layoutList(): readonly TollGateLayout[] {
    return this.layouts;
  }

  /** Restores every gate to standing. Used when the world is rebuilt. */
  reset(): void {
    this.brokenAt.fill(null);
  }
}
