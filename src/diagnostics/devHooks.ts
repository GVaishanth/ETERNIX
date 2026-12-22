import { useAppStore } from '../state/appStore';
import { useDiagnosticsStore, type DiagnosticError } from './diagnosticsStore';
import type { DiagnosticsSnapshot } from './snapshot';

/**
 * Development-only read access for browser tests. Installed only in DEV builds (see main.tsx),
 * so it never ships to production. It exposes read-only views of the stores.
 */

export interface StreetRacerDebugApi {
  getSnapshot(): DiagnosticsSnapshot | null;
  getErrors(): DiagnosticError[];
  getHud(): { speedKph: number; speedMph: number; direction: string; drifting: boolean };
  isPaused(): boolean;
  /** Race read access and staging (Part 6). Set by installRaceDebug while a race-enabled world is mounted. */
  race?: import('../race/raceDebug').RaceDebugApi;
  /** Police pursuit read access (Part 7). Set by installPursuitDebug while a city world is mounted. */
  pursuit?: import('../pursuit/pursuitDebug').PursuitDebugApi;
  /** Lighting, weather, quality, audio, and renderer read-out (Part 10). Installed by the PresentationProbe in DEV. */
  presentation?: () => import('./presentationDebug').PresentationReadout;
  /** The race bar and markers, read only (DEV only, Stage 30). Installed by RaceLayer while a race world is mounted. */
  raceVisuals?: () => import('../render/raceVisuals').RaceVisualReadout;
  /** DEV only (Stage 31): a QA outline around the drawn gate bar, outside the gate mesh. Off by default. */
  raceOutline?: (on: boolean) => void;
  /** DEV only (Stage 31): checkpoint telemetry rows recorded from controller state transitions. Set by installRaceDebug. */
  raceTelemetry?: () => import('../race/qaRaceTelemetry').TelemetryRow[];
  /** Navigation route read-out (the goal, lane count, length, and end points). Installed while a world with lanes is mounted. */
  navigation?: { getRoute(): import('../navigation/navigationRuntime').NavigationReadout | null };
  /** Places the player's car, for browser checks. Installed by App while a world is mounted (DEV only). */
  vehicle?: { place(position: { x: number; y: number; z: number }, yawRadians: number, speedMps?: number): void };
  /** Toll gate states (id and break time), for browser checks. Installed by App while a world is mounted (DEV only). */
  tollGates?: () => import('../simulation/tollGates').TollGateState[];
  /** Level crossing state (barrier, lights, train), for browser checks. Installed by App while a city world is mounted (DEV only). */
  railCrossing?: () => import('../simulation/railCrossing').RailCrossingSnapshot | null;
  /** The player's car position (simulation x, z) and speed (m/s), for browser checks (DEV only). */
  carPosition?: () => { x: number; y: number; z: number; speed: number };
  /** DEV only: the jump's progress (0..1) and the world's time scale this frame. */
  jumpState?: () => { progress: number; scale: number; jumping: boolean };
  /** DEV only: the camera's position in simulation space, updated each frame. */
  cameraSim?: { x: number; y: number; z: number } | null;
  /** DEV only: a free camera for browser checks (simulation space). Null or absent = the normal camera. */
  cameraOverride?: { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fovDegrees?: number } | null;
  /** Drawn car position. The drawn car is the physics car (no separate arc). */
  renderCarPosition?: () => { x: number; y: number; z: number };
  /** Red-light violations so far in the world (DEV only). */
  signalViolations?: () => number;
  /** The light an axis shows at a junction now (DEV only). */
  signalLight?: (junctionId: string, axis: 'NS' | 'EW') => 'green' | 'yellow' | 'red' | null;
  /** The AI cars on the road (traffic and opponents): key, position, speed, and the approach light (DEV only). */
  aiCars?: () => Array<{ key: string; x: number; z: number; speed: number; trafficId: number | null; light: string | null; toLineMeters: number | null }>;
  /** The AI car the pursuit is chasing (its key), or null (DEV only). */
  aiOffender?: () => string | null;
}

declare global {
  interface Window {
    __STREET_RACER_DEBUG__?: StreetRacerDebugApi;
  }
}

export function installDevHooks(target: Window): () => void {
  const api: StreetRacerDebugApi = {
    getSnapshot: () => useDiagnosticsStore.getState().snapshot,
    getErrors: () => useDiagnosticsStore.getState().errors,
    getHud: () => {
      const hud = useAppStore.getState().hud;
      return { speedKph: hud.speedKph, speedMph: hud.speedMph, direction: hud.direction, drifting: hud.drifting };
    },
    isPaused: () => useAppStore.getState().paused,
  };
  target.__STREET_RACER_DEBUG__ = api;
  return () => {
    delete target.__STREET_RACER_DEBUG__;
  };
}
