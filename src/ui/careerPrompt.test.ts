import { describe, expect, it } from 'vitest';
import { TOUCH_PROMPT_HIDE_MS, careerPromptCopy, careerPromptVisible } from './careerPrompt';

describe('careerPromptVisible', () => {
  it('shows while the career has not started and the player is in the game', () => {
    expect(careerPromptVisible({ started: false, hubOpen: false, dismissed: false })).toBe(true);
  });

  it('hides once the career has started', () => {
    expect(careerPromptVisible({ started: true, hubOpen: false, dismissed: false })).toBe(false);
  });

  it('steps aside while the career hub is open', () => {
    expect(careerPromptVisible({ started: false, hubOpen: true, dismissed: false })).toBe(false);
  });

  it('stays hidden after the player dismisses it', () => {
    expect(careerPromptVisible({ started: false, hubOpen: false, dismissed: true })).toBe(false);
  });
});

describe('careerPromptCopy', () => {
  it('names the C key with a keyboard', () => {
    expect(careerPromptCopy(false)).toEqual({ keyLabel: 'C', text: 'Press C to start career mode' });
  });

  it('names the Career panel on a touch screen, with no key badge', () => {
    const copy = careerPromptCopy(true);
    expect(copy.keyLabel).toBeNull();
    expect(copy.text).not.toMatch(/press c/i);
    expect(copy.text).toMatch(/career panel/i);
  });
});

describe('TOUCH_PROMPT_HIDE_MS', () => {
  it('hides the touch prompt after a few seconds, not at once and not never', () => {
    expect(TOUCH_PROMPT_HIDE_MS).toBeGreaterThanOrEqual(5000);
    expect(TOUCH_PROMPT_HIDE_MS).toBeLessThanOrEqual(15000);
  });
});
