import { useCallback, useEffect, useRef } from 'react';

/**
 * How long a sent draw may go unanswered before the player can try again, so a
 * dropped connection doesn't leave them without a way to draw.
 */
const RETRY_AFTER_MS = 5000;

/**
 * One draw per turn, however many controls offer it. Between the tap and the
 * engine's answer all of them are still on the screen, so they share this
 * guard: whichever is tapped first draws, and the rest do nothing.
 */
export function useDrawOnce(canDraw: boolean, draw: () => void): () => void {
  const latest = useRef({ canDraw, draw });
  latest.current = { canDraw, draw };
  const sent = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (canDraw) sent.current = false;
    return () => clearTimeout(retry.current);
  }, [canDraw]);
  return useCallback(() => {
    if (sent.current || !latest.current.canDraw) return;
    sent.current = true;
    retry.current = setTimeout(() => {
      sent.current = false;
    }, RETRY_AFTER_MS);
    latest.current.draw();
  }, []);
}
