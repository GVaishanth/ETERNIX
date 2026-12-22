import { describe, expect, it } from 'vitest';
import { unwrapRoute } from './minimapNavigation';

/*
 * The full map of a loop draws one period, so a route that crosses the seam must stay continuous (planned step 2:
 * the navigation line was cut at the map edge).
 */

describe('unwrapRoute (full map, loop seam)', () => {
  const period = 2000;

  it('keeps a route continuous across the seam, where the raw points wrap to the other edge', () => {
    // Raw points wrap at the period: the route crosses the seam between 1995 and 5.
    const raw = [1980, 1990, 1995, 5, 15].map((x) => ({ x, z: 100 }));
    const out = unwrapRoute(raw, period);
    for (let i = 1; i < out.length; i += 1) {
      const a = out[i - 1];
      const b = out[i];
      if (!a || !b) throw new Error('missing point');
      expect(Math.abs(b.x - a.x)).toBeLessThan(period / 2);
    }
    // The unwrapped path goes on past the period edge: 5 becomes 2005.
    expect(out[3]?.x).toBe(2005);
  });

  it('leaves the points unchanged on a finite world', () => {
    const raw = [{ x: 0, z: 0 }, { x: 900, z: 0 }];
    expect(unwrapRoute(raw, null)).toEqual([
      { x: 0, z: 0 },
      { x: 900, z: 0 },
    ]);
  });

  it('is empty for an empty route', () => {
    expect(unwrapRoute([], period)).toEqual([]);
  });
});
