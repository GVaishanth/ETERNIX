import type { RaceEventDefinition } from './raceTypes';
import type { RaceRoute } from './raceRoute';

/*
 * DEV-only, read-only race telemetry (Stage 31). It watches the race store snapshot, which the RaceController builds
 * from its own director state: the phase, the next gate, and the DEV playerTrace.gatesPassed. It records each transition
 * the controller makes. It never decides progression. A checkpoint is recorded only when the controller's gatesPassed
 * rises, never from distance or position. Installed only from installRaceDebug, which runs only in DEV builds.
 */

/** One gate of the route, with the lane anchor it came from. */
export interface TelemetryTarget {
  id: string;
  label: string;
  laneId: string;
  station: number;
  x: number;
  z: number;
  /** The route-derived height of the gate's lane at the gate, metres. */
  heightMeters: number;
}

/** The snapshot fields the recorder reads. Structural, so the recorder needs no store import. */
export interface TelemetrySnapshot {
  phase: string;
  nextGate: string | null;
  raceSeconds: number;
  playerTrace: { gatesPassed: number } | null;
}

/** The gate bar as drawn (the RaceVisualReadout gate). */
export interface TelemetryBar {
  visible: boolean;
  simX: number;
  simZ: number;
  heightMeters: number;
  barWorldY: number;
}

export interface TelemetryRow {
  seq: number;
  event: string;
  /** Simulation race clock, seconds (the controller's session time). */
  raceSeconds: number;
  /** Browser clock at the record, milliseconds (performance.now). */
  wallMs: number;
  raceId: string | null;
  checkpointId: string | null;
  laneId: string | null;
  station: number | null;
  expectedHeightMeters: number | null;
  gateHeightMeters: number | null;
  barWorldY: number | null;
  /** True when the drawn bar sits at this target's XZ. Null when there is no target or no bar read-out. */
  barMatchesTarget: boolean | null;
  phaseBefore: string;
  phaseAfter: string;
}

export interface TelemetryContext {
  raceId: string | null;
  targets: readonly TelemetryTarget[];
  readBar: () => TelemetryBar | null;
  wallMs: number;
}

/** Pairs each route gate with the anchor (lane and station) it was built from. Ids are the anchor ids. */
export function telemetryTargets(event: RaceEventDefinition, route: RaceRoute): TelemetryTarget[] {
  const anchors = [...event.checkpoints, event.finish];
  return route.gates.map((gate) => {
    const anchor = anchors.find((a) => a.id === gate.id);
    return {
      id: gate.id,
      label: gate.label,
      laneId: anchor?.laneId ?? '',
      station: anchor?.s ?? Number.NaN,
      x: gate.x,
      z: gate.z,
      heightMeters: gate.heightMeters,
    };
  });
}

const XZ_TOLERANCE_METERS = 0.05;

export class RaceTelemetryRecorder {
  readonly rows: TelemetryRow[] = [];
  private prev: TelemetrySnapshot | null = null;
  private seq = 0;

  observe(next: TelemetrySnapshot, ctx: TelemetryContext): void {
    const prev = this.prev;
    this.prev = next;
    if (!prev) return;
    const prevGates = prev.playerTrace?.gatesPassed ?? 0;
    const nextGates = next.playerTrace?.gatesPassed ?? prevGates;
    if (prev.phase === next.phase && prev.nextGate === next.nextGate && prevGates === nextGates) return;

    const push = (event: string, target: TelemetryTarget | null) => {
      const bar = ctx.readBar();
      const matches = target && bar ? bar.visible && Math.abs(bar.simX - target.x) < XZ_TOLERANCE_METERS && Math.abs(bar.simZ - target.z) < XZ_TOLERANCE_METERS : null;
      this.seq += 1;
      this.rows.push({
        seq: this.seq,
        event,
        raceSeconds: next.raceSeconds,
        wallMs: ctx.wallMs,
        raceId: ctx.raceId,
        checkpointId: target ? target.id : null,
        laneId: target ? target.laneId : null,
        station: target ? target.station : null,
        expectedHeightMeters: target ? target.heightMeters : null,
        gateHeightMeters: bar ? bar.heightMeters : null,
        barWorldY: bar ? bar.barWorldY : null,
        barMatchesTarget: matches,
        phaseBefore: prev.phase,
        phaseAfter: next.phase,
      });
    };

    // 1. Gates the controller counted as passed (the cause). The gate is the target at that index; the last gate is the finish.
    const count = ctx.targets.length;
    for (let g = prevGates; g < nextGates && count > 0; g += 1) {
      const target = ctx.targets[g % count] ?? null;
      const isFinish = g === count - 1;
      push(isFinish ? 'finish-acknowledged' : 'checkpoint-acknowledged', target);
    }

    // 2. Phase transitions the controller made (the effect).
    if (prev.phase !== next.phase) {
      if (next.phase === 'COUNTDOWN') push('race-entered', null);
      if (prev.phase === 'COUNTDOWN' && next.phase === 'RACING') {
        push('countdown-completed', null);
        push('racing-entered', null);
      }
      if (next.phase === 'FINISHED') push('race-finished', null);
    }

    // 3. The next target the controller shows. After the finish it wraps, so nothing is shown once the race is over.
    const racing = next.phase === 'COUNTDOWN' || next.phase === 'RACING' || next.phase === 'PAUSED';
    if (racing && prev.nextGate !== next.nextGate && next.nextGate !== null) {
      const target = ctx.targets.find((t) => t.label === next.nextGate) ?? null;
      push(prev.nextGate === null ? 'target-active' : 'next-target-active', target);
    }
  }
}
