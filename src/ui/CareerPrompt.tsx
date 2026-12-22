import { useEffect, useState, type MouseEvent } from 'react';
import { buildCareerView } from '../career/careerModel';
import { useGarageStore } from '../garage/garageService';
import { useCareerUiStore } from '../state/careerUiStore';
import { TOUCH_PROMPT_HIDE_MS, careerPromptCopy, careerPromptVisible } from './careerPrompt';

/**
 * "Press C to start career mode" on a keyboard, and "Tap the Career panel to start career mode" on a touch screen. The
 * prompt does not take input and does not block the game. The close button hides it for the session. On a touch screen
 * it also hides itself after TOUCH_PROMPT_HIDE_MS, so it does not sit over the minimap and the pedals.
 */
export function CareerPrompt() {
  const garage = useGarageStore((state) => state.garage);
  const career = useGarageStore((state) => state.career);
  const hubOpen = useCareerUiStore((state) => state.open);
  const [dismissed, setDismissed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const coarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
  const started = buildCareerView({ garage, career }).started;

  useEffect(() => {
    if (!coarsePointer) return;
    const id = window.setTimeout(() => setTimedOut(true), TOUCH_PROMPT_HIDE_MS);
    return () => window.clearTimeout(id);
  }, [coarsePointer]);

  if (!careerPromptVisible({ started, hubOpen, dismissed: dismissed || timedOut })) return null;

  const close = (event: MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.blur();
    setDismissed(true);
  };
  const copy = careerPromptCopy(coarsePointer);

  return (
    <div className="career-prompt" role="status">
      {copy.keyLabel ? (
        <span className="career-prompt-key" aria-hidden="true">
          {copy.keyLabel}
        </span>
      ) : null}
      <span className="career-prompt-text">{copy.text}</span>
      <button type="button" className="career-prompt-close" aria-label="Dismiss the career prompt" onClick={close}>
        ×
      </button>
    </div>
  );
}
