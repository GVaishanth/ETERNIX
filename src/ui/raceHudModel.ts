import { formatPlace } from '../race/raceFormat';
import type { RaceSnapshot } from '../state/raceStore';

/* Race HUD model (Stage 32). Pure, over the authoritative race snapshot. It derives nothing of its own. */

/** The race states the HUD shows. Null when no race HUD applies. */
export type HudState = 'COUNTDOWN' | 'RACING' | 'PAUSED' | 'FINISHED';

export function hudState(race: RaceSnapshot): HudState | null {
  if (race.phase === 'PAUSED') return 'PAUSED';
  if (race.phase === 'COUNTDOWN' || race.phase === 'RACING' || race.phase === 'FINISHED') return race.phase;
  return null;
}

/** The race clock. After the finish it is the authoritative finish time, so it stays frozen there. */
export function clockSeconds(race: RaceSnapshot): number {
  if (race.phase === 'FINISHED' && race.result?.finishSeconds != null) return race.result.finishSeconds;
  return race.raceSeconds;
}

export interface CheckpointPip {
  label: string;
  state: 'done' | 'current' | 'upcoming';
}

/** One pip per checkpoint to acknowledge, across laps. The finish is the last one. */
export function checkpointPips(race: RaceSnapshot): CheckpointPip[] {
  const count = race.gateLabels.length;
  const pips: CheckpointPip[] = [];
  if (count === 0) return pips;
  for (let i = 0; i < race.checkpointTotal; i += 1) {
    const done = race.phase === 'FINISHED' || i < race.gatesPassed;
    const state = done ? 'done' : i === race.gatesPassed ? 'current' : 'upcoming';
    pips.push({ label: race.gateLabels[i % count] ?? '', state });
  }
  return pips;
}

/** The next checkpoint, with its route distance while the player is on the route. Null after the finish. */
export function nextTarget(race: RaceSnapshot): { label: string; meters: number | null } | null {
  if (!race.nextGate || race.phase === 'FINISHED' || race.phase === 'FAILED') return null;
  return { label: race.nextGate, meters: race.nextGateMeters };
}

/** The player's place, or null when the race has not established one. */
export function placeOf(race: RaceSnapshot): { ordinal: string; of: number } | null {
  const place = race.phase === 'FINISHED' ? (race.result?.place ?? null) : race.place;
  if (place === null || !Number.isInteger(place) || place < 1 || place > race.totalRacers) return null;
  return { ordinal: formatPlace(place), of: race.totalRacers };
}

/** Metres to the nearest 10 m below a kilometre, then kilometres to one decimal place. */
export function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`;
}

export type HudEvent = { kind: 'checkpoint'; label: string; completed: number; total: number } | { kind: 'finished'; seconds: number };

/**
 * Feedback due between two snapshots. A checkpoint is reported once, when the director's count rises in the same attempt;
 * an out-of-order crossing does not move the count, so it reports nothing. The finish is reported once, when the phase
 * first becomes FINISHED with a result.
 */
export function hudEvents(prev: RaceSnapshot, next: RaceSnapshot): HudEvent[] {
  const events: HudEvent[] = [];
  const sameAttempt = prev.attemptId === next.attemptId;
  if (sameAttempt && next.gatesPassed > prev.gatesPassed && next.result === null && next.gateLabels.length > 0) {
    const label = next.gateLabels[(next.gatesPassed - 1) % next.gateLabels.length] ?? '';
    events.push({ kind: 'checkpoint', label, completed: next.gatesPassed, total: next.checkpointTotal });
  }
  const finish = next.result;
  if (next.phase === 'FINISHED' && finish?.outcome === 'finished' && finish.finishSeconds !== null && (prev.phase !== 'FINISHED' || !sameAttempt)) {
    events.push({ kind: 'finished', seconds: finish.finishSeconds });
  }
  return events;
}
