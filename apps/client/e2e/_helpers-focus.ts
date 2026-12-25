import { type Page, expect } from '@playwright/test';

/** Whether the focused element draws a focus ring. */
export function focusRingShown(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const el = document.activeElement;
    return !!el?.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none';
  });
}

/**
 * Deal the player a pair of 7 sou and have the next bot discard the third, so
 * the first discard is answered by an offer of Peng and Pass.
 */
export async function scriptPengOffer(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const g = globalThis as {
      __MAHJONG_TEST_SEED__?: number;
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { discards?: object[] }>;
    };
    g.__MAHJONG_TEST_SEED__ = 30;
    g.__MAHJONG_TEST_BOT_SCRIPTS__ = {
      1: { discards: [{ kind: 'suit', suit: 'sou', rank: 7, copy: 0 }] },
      2: {},
      3: {},
    };
  });
}

/** How many sets the player has called, and whose discard was last. */
export function readTable(page: Page): Promise<{ called: number; discarder: number | undefined }> {
  return page.evaluate(() => {
    const get = (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => {
          state: { melds: Record<number, unknown[]>; lastDiscard?: { from: number } };
          you: number;
        };
      }
    ).__MAHJONG_TEST_GET_STATE__!;
    const { state, you } = get();
    return { called: state.melds[you]!.length, discarder: state.lastDiscard?.from };
  });
}

/** End the hand in a draw. Call it on the player's turn, when no bot is about to act. */
export async function endHandInDraw(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => { state: object; setState: (s: object) => void };
      }
    ).__MAHJONG_TEST_GET_STATE__!();
    store.setState({
      ...store.state,
      phase: 'resolved',
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    });
  });
  await expect(page.getByRole('button', { name: 'Start next hand' })).toBeVisible();
}
