/**
 * When the "Press C to start career mode" prompt shows. Pure, so it is tested without the HUD.
 *
 * The prompt shows while the career has not started, the career hub is closed (the hub is where the career starts),
 * and the player has not dismissed it in this session.
 */
export interface CareerPromptInput {
  /** The career has been started (the hub's Start career). */
  readonly started: boolean;
  /** The career hub is open. The prompt steps aside while it is. */
  readonly hubOpen: boolean;
  /** The player closed the prompt this session. */
  readonly dismissed: boolean;
}

export function careerPromptVisible(input: CareerPromptInput): boolean {
  return !input.started && !input.hubOpen && !input.dismissed;
}

/**
 * On a touch screen the prompt hides itself after this long. A phone has no C key, so the prompt there points at the
 * Career panel on the HUD instead, and it leaves the map and the pedals clear once the player has read it.
 */
export const TOUCH_PROMPT_HIDE_MS = 8000;

/** The prompt's wording. On a touch screen (coarse pointer) there is no C key, so it names the Career panel instead. */
export function careerPromptCopy(coarsePointer: boolean): { keyLabel: string | null; text: string } {
  return coarsePointer
    ? { keyLabel: null, text: 'Tap the Career panel to start career mode' }
    : { keyLabel: 'C', text: 'Press C to start career mode' };
}
