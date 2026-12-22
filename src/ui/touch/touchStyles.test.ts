import { beforeAll, describe, expect, it } from 'vitest';

/*
 * Regression guards for the gesture rules in styles.css. A browser run checks the live behaviour (see the mobile report);
 * these keep the rules from being deleted by accident.
 */

/** The stylesheet text. Read at run time: vitest does not expose CSS as a string through ?raw. */
let css = '';
beforeAll(async () => {
  const name = 'node:fs';
  const fs = (await import(/* @vite-ignore */ name)) as unknown as { readFileSync(path: URL, encoding: 'utf8'): string };
  css = fs.readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
});

/** The declaration block that follows a selector (first match). */
function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return '';
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

describe('gesture rules in styles.css', () => {
  it('stops rubber-band overscroll on the page', () => {
    expect(css).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overscroll-behavior:\s*none/);
  });

  it('keeps the game stage and the touch controls from panning, pinching, or selecting', () => {
    expect(block('.game-stage')).toMatch(/touch-action:\s*none/);
    expect(block('.game-stage')).toMatch(/user-select:\s*none/);
    expect(block('.touch-layer')).toMatch(/touch-action:\s*none/);
    expect(css).toMatch(/\.touch-control,\s*\.touch-joystick\s*\{[^}]*touch-action:\s*none/);
    expect(css).toMatch(/\.touch-control,\s*\.touch-joystick\s*\{[^}]*user-select:\s*none/);
  });

  it('lets the scrolling overlays keep vertical pan, so menus still scroll', () => {
    expect(css).toMatch(/\.garage-overlay,\s*\.career-overlay\s*\{[^}]*touch-action:\s*pan-y/);
  });

  it('does not disable browser gestures globally: the only touch-action none rules are scoped to the game and controls', () => {
    const globalNone = css.match(/(^|\n)(html|body|#root|\*)\s*\{[^}]*touch-action:\s*none/g) ?? [];
    expect(globalNone).toEqual([]);
  });

  it('applies the touch and mobile layout only to a coarse pointer', () => {
    expect(css).toMatch(/@media \(pointer: coarse\)\s*\{/);
    expect(css).toMatch(/@media \(pointer: coarse\) and \(orientation: landscape\)\s*\{/);
  });

  it('turns off the touch-control transitions for reduced motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.touch-control,\s*\.touch-joystick-knob\s*\{\s*transition:\s*none/);
  });
});
