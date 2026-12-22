import { useEffect } from 'react';
import type { RaceVisualPool } from './raceVisuals';

/**
 * Mounts the race visuals inside the mirrored SimRoot. RenderLoop writes their state each frame, so race visuals cause
 * no React rerenders. The pool is disposed on unmount.
 */
export function RaceLayer({ pool }: { pool: RaceVisualPool }) {
  useEffect(() => {
    // DEV only: a read-only view of the bar and markers for browser checks (Stage 30). Removed on unmount.
    if (import.meta.env.DEV && window.__STREET_RACER_DEBUG__) {
      window.__STREET_RACER_DEBUG__.raceVisuals = () => pool.readout();
      // DEV only (Stage 31): a QA outline beside the bar, off unless a browser check turns it on.
      window.__STREET_RACER_DEBUG__.raceOutline = (on: boolean) => pool.setDiagnosticOutline(on);
    }
    return () => {
      if (import.meta.env.DEV && window.__STREET_RACER_DEBUG__) {
        delete window.__STREET_RACER_DEBUG__.raceVisuals;
        delete window.__STREET_RACER_DEBUG__.raceOutline;
      }
      pool.dispose();
    };
  }, [pool]);
  return <primitive object={pool.root} />;
}
