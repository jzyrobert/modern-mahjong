import type { Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';
import {
  type Box,
  handTileBoxes,
  overlaps,
  setupThreeTableHooks,
  startSolo,
  waitForDealSettled,
} from './_helpers-three-table';

/**
 * The upright 3D phone's lower band: the last discard and the turn on one line
 * between the hand and the footer, with one gold control at the thumb's side.
 */
setupThreeTableHooks();
// Only settled layouts are measured here, so tiles needn't take their full flights.
test.use({ reducedMotion: 'reduce' });

const GOLD = 'rgb(216, 168, 90)';
const right = (b: Box) => b.x + b.width;
const bottom = (b: Box) => b.y + b.height;
const middle = (b: Box) => b.y + b.height / 2;

type State = import('@mahjong/game-logic').GameState;
type Hook = {
  __MAHJONG_TEST_GET_STATE__: () => {
    state: State;
    setState: (s: State) => void;
    setSettings: (s: object) => void;
  };
};

/** The player is to draw, right after the seat before them threw a tile. */
const toDraw = (page: Page) =>
  page.evaluate(() => {
    const { state, setState } = (globalThis as unknown as Hook).__MAHJONG_TEST_GET_STATE__();
    const own = state.hands[0];
    const thrown = state.hands[3][0]!;
    const back = own.length > 13 ? own.slice(13) : [];
    const { pendingClaims: _claims, ...rest } = state;
    setState({
      ...rest,
      phase: 'turn',
      turn: 0,
      hasDrawn: false,
      hands: { ...state.hands, 0: own.slice(0, 13), 3: state.hands[3].slice(1) },
      wall: [...state.wall, ...back],
      discards: { 0: [], 1: [], 2: [], 3: [thrown] },
      discardOrder: [{ tile: thrown, from: 3 }],
    } as State);
  });

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [412, 700],
  [412, 915],
] as const) {
  test(`the row under the hand is level, in reach and mirrored (${width}×${height})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    await toDraw(page);
    await expect(page.getByTestId('own-hand-tile')).toHaveCount(13);

    let hand: Box[] | null = null;
    for (const thumbSide of ['off', 'right', 'left'] as const) {
      await page.evaluate(
        (side) =>
          (globalThis as unknown as Hook)
            .__MAHJONG_TEST_GET_STATE__()
            .setSettings({ thumbSide: side }),
        thumbSide,
      );
      const thumbDraw = page.getByTestId('thumb-draw');
      await expect(thumbDraw).toHaveCount(thumbSide === 'off' ? 0 : 1);
      await waitForDealSettled(page);
      const chip = page.getByTestId('turn-chip');
      await expect(chip).toContainText('Your turn · draw');
      const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
      const [tray, discard, tile, turn] = (await Promise.all(
        ['action-tray', 'table-chip', 'table-chip-tile', 'turn-chip'].map(box),
      )) as [Box, Box, Box, Box];

      // Two halves of one line, the turn at the thumb's side.
      expect(Math.abs(middle(discard) - middle(turn))).toBeLessThanOrEqual(1);
      const [first, second] = thumbSide === 'left' ? [turn, discard] : [discard, turn];
      expect(second.x - right(first)).toBeGreaterThanOrEqual(8);
      expect(first.x).toBeGreaterThanOrEqual(12 - 0.5);
      expect(right(second)).toBeLessThanOrEqual(width - 12 + 0.5);
      if (thumbSide === 'left') expect(turn.x).toBeCloseTo(12, 0);
      else expect(right(turn)).toBeCloseTo(width - 12, 0);
      for (const b of [discard, turn]) {
        expect(b.y).toBeGreaterThanOrEqual(tray.y - 0.5);
        expect(bottom(b)).toBeLessThanOrEqual(bottom(tray) + 0.5);
      }
      expect(tray.height).toBeCloseTo(84, 0);
      expect(tile.width).toBeCloseTo(38, 0);
      expect(tile.height).toBeCloseTo(52, 0);

      // Clear of the hand, which stands still whatever is under it.
      const tiles = await handTileBoxes(page);
      const handBottom = Math.max(...tiles.map(bottom));
      expect(Math.min(discard.y, turn.y) - handBottom).toBeGreaterThanOrEqual(4);
      if (hand) {
        for (const [i, b] of tiles.entries()) {
          expect(Math.abs(b.x - hand[i]!.x)).toBeLessThan(1);
          expect(Math.abs(b.y - hand[i]!.y)).toBeLessThan(1);
        }
      }
      hand ??= tiles;

      // The footer is one row of full targets under it.
      const targets = page.locator(
        thumbSide === 'off'
          ? '[aria-label^="Sort by"]'
          : '[data-testid="thumb-controls"] [role="button"]',
      );
      const boxes = await targets.evaluateAll((els) =>
        els.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { x, y, width, height };
        }),
      );
      expect(boxes).toHaveLength(3);
      for (const b of boxes) {
        expect(b.width).toBeGreaterThanOrEqual(44 - 0.001);
        expect(b.height).toBeGreaterThanOrEqual(44 - 0.001);
        expect(b.y - bottom(tray)).toBeGreaterThanOrEqual(4 - 0.5);
        expect(bottom(b)).toBeLessThanOrEqual(height - 12 + 0.5);
        expect(overlaps(b, turn)).toBe(false);
      }

      // One solid gold control: Draw, wherever that is.
      const draw = thumbSide === 'off' ? chip : thumbDraw;
      const gold = await page.evaluate(
        (gold) =>
          Array.from(
            document.querySelectorAll('[data-testid="table-3d"] :is(button, [role="button"])'),
          )
            .filter((el) => getComputedStyle(el).backgroundColor === gold)
            .map((el) => el.getAttribute('data-testid')),
        GOLD,
      );
      expect(gold).toEqual([thumbSide === 'off' ? 'turn-chip' : 'thumb-draw']);
      const drawBox = (await draw.boundingBox())!;
      expect(Math.min(drawBox.width, drawBox.height)).toBeGreaterThanOrEqual(44 - 0.001);
    }

    // Drawing changes the turn's words. The last discard stays where it was.
    const before = (await page.getByTestId('table-chip').boundingBox())!;
    await page.evaluate(() => {
      const { state, setState } = (globalThis as unknown as Hook).__MAHJONG_TEST_GET_STATE__();
      setState({
        ...state,
        hasDrawn: true,
        hands: { ...state.hands, 0: [...state.hands[0], state.wall.at(-1)!] },
        wall: state.wall.slice(0, -1),
      });
    });
    await expect(page.getByTestId('turn-chip')).toContainText('Your turn · discard');
    await expect(page.getByTestId('thumb-next')).toBeVisible();
    const after = (await page.getByTestId('table-chip').boundingBox())!;
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);
    expect(errors, 'console / page errors').toEqual([]);
  });
}
