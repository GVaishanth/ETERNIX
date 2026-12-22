import { describe, expect, it } from 'vitest';
import {
  EVENING_NIGHT_LEVEL,
  LIGHTS_FADE_SPAN,
  LIGHTS_ON_LATEST,
  buildingLightOn,
  lightsOnStart,
} from './surfaceDetail';

/** Evenly spread seeds in [0, 1). Stands in for the shader's position hash. */
function seeds(count: number): number[] {
  return Array.from({ length: count }, (_, i) => (i + 0.5) / count);
}

describe('building window light', () => {
  it('starts each building at a random level below the latest start', () => {
    for (const seed of seeds(200)) {
      expect(lightsOnStart(seed)).toBeGreaterThanOrEqual(0);
      expect(lightsOnStart(seed)).toBeLessThanOrEqual(LIGHTS_ON_LATEST);
    }
    expect(new Set(seeds(200).map(lightsOnStart)).size).toBeGreaterThan(100);
  });

  it('is fully dark in full day', () => {
    for (const seed of seeds(200)) expect(buildingLightOn(seed, 0)).toBe(0);
  });

  it('is fully on at the evening preset, so it is constant from the evening on', () => {
    expect(LIGHTS_ON_LATEST + LIGHTS_FADE_SPAN).toBeLessThanOrEqual(EVENING_NIGHT_LEVEL);
    for (const seed of seeds(200)) {
      expect(buildingLightOn(seed, EVENING_NIGHT_LEVEL)).toBe(1);
      expect(buildingLightOn(seed, 1)).toBe(1);
    }
  });

  it('switches buildings on at different times during dusk, not all at once', () => {
    const midDusk = seeds(1000).map((seed) => buildingLightOn(seed, 0.2));
    const onShare = midDusk.filter((value) => value > 0.5).length / midDusk.length;
    expect(onShare).toBeGreaterThan(0.1);
    expect(onShare).toBeLessThan(0.9);
  });

  it('never dims as the night deepens', () => {
    for (const seed of seeds(50)) {
      let previous = -1;
      for (let level = 0; level <= 1.0001; level += 0.01) {
        const value = buildingLightOn(seed, level);
        expect(value).toBeGreaterThanOrEqual(previous);
        previous = value;
      }
    }
  });
});
