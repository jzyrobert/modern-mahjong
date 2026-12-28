import type { Page } from '@playwright/test';
import { clearReplayStorage, expect, test, waitForUserDrawCue } from './_helpers';

// Inject results at a stable turn so an incoming bot delta cannot replace
// the fixture. The result is the only place to save on a phone at hand end.
const TEST_SEED = 5;

test.beforeEach(async ({ page }) => {
  await clearReplayStorage(page);
  await page.addInitScript((seed) => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
  }, TEST_SEED);
});

async function reachPostHandPopup(page: Page): Promise<void> {
  await page.setViewportSize({ width: 412, height: 906 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  // Discard once so the draft has a frame, then wait for the bot
  // round-trip — injecting `lastResult` mid-loop races with each bot
  // delta clearing it back to null.
  await page.getByTestId('own-hand-tile').first().click();
  await waitForUserDrawCue(page, 30_000);

  await page.evaluate(() => {
    const store = (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => {
          state: unknown;
          setState: (s: unknown) => void;
        };
      }
    ).__MAHJONG_TEST_GET_STATE__?.();
    if (!store?.state) throw new Error('engine state not ready');
    const cur = store.state as Record<string, unknown>;
    store.setState({
      ...cur,
      phase: 'resolved',
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    });
  });
  // Drawn-game banner is unique to the resolved-panel render — the
  // win-only branches don't render in a draw.
  const result = page.getByRole('region', { name: 'Drawn game (wall empty)' });
  await expect(result.getByText('Wall empty', { exact: true })).toBeVisible();
  await expect(result.getByText('Drawn game', { exact: true })).toBeVisible();
}

test('post-hand SAVE button: saving and stopping preserve the same local replay', async ({
  page,
}) => {
  await reachPostHandPopup(page);

  const saveButton = page.getByRole('button', { name: 'Save replay' });
  await expect(saveButton).toBeVisible();
  // A denied write must leave the draft available for retry. Restore the
  // original storage implementation in this one browser context.
  const restore = await page.evaluateHandle(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('mj.replay.v1.')) throw new DOMException('Denied', 'SecurityError');
      return write.call(this, key, value);
    };
    return () => {
      Storage.prototype.setItem = write;
    };
  });
  await saveButton.click();
  await expect(page.getByTestId('result-save-feedback')).toContainText('Could not save');
  await expect(saveButton).toBeEnabled();
  await restore.evaluate((reset) => reset());
  await restore.dispose();
  await saveButton.click();

  await expect(page.getByRole('button', { name: 'Stop saving' })).toBeVisible();

  await expect(page.getByTestId('result-save-feedback')).toContainText('Replay saved');
  // The session marker is removed when saving stops. Only the library
  // index and the actual replay are meant to survive.
  const readReplay = () =>
    page.evaluate(() => {
      const index = JSON.parse(localStorage.getItem('mj.replay.v1.index') ?? '{}');
      const ids = index.headers?.map((h: { id: string }) => h.id) ?? [];
      return { ids, record: localStorage.getItem(`mj.replay.v1.${ids[0]}`) };
    });
  const saved = await readReplay();
  expect(saved.ids).toHaveLength(1);
  expect(saved.record).toBeTruthy();

  await page.getByRole('button', { name: 'Stop saving' }).click();
  await expect(page.getByRole('button', { name: 'Save replay' })).toBeVisible();
  await expect(page.getByTestId('result-save-feedback')).toContainText('Saving stopped');
  expect(await readReplay()).toEqual(saved);
});

test('post-hand SAVE button: hidden when auto-record is on', async ({ page }) => {
  await page.addInitScript(() => {
    const existing = (() => {
      try {
        return JSON.parse(localStorage.getItem('mj.settings.v1') ?? '{}') as Record<
          string,
          unknown
        >;
      } catch {
        return {};
      }
    })();
    localStorage.setItem(
      'mj.settings.v1',
      JSON.stringify({ ...existing, autoRecordReplays: true }),
    );
  });
  await reachPostHandPopup(page);
  await expect(page.getByRole('button', { name: 'Save replay' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Stop saving' })).toBeHidden();

  // The last hand may be the last chance to flag an automatic write failure.
  // Keep the warning visible even while manual controls are hidden.
  const feedback = page.getByTestId('result-save-feedback');
  await page.evaluate(() => globalThis.__MAHJONG_TEST_RECORDER__!.setState({ saveFailed: true }));
  await expect(feedback).toContainText('Latest changes not saved');
  await expect(feedback).toContainText('or you leave');
  await page.evaluate(() => globalThis.__MAHJONG_TEST_RECORDER__!.setState({ saveFailed: false }));
  await expect(feedback).toBeHidden();
});

test('a win, next hand and shuffle fit a small phone in both orientations', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    globalThis.__MAHJONG_TEST_HOLD_DICE__ = true;
    globalThis.__MAHJONG_TEST_SHUFFLE_MS__ = 30_000;
    localStorage.setItem('mj.settings.v1', JSON.stringify({ animations: false, sound: false }));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  const dice = page.getByTestId('dice-ceremony-glass');
  await dice.click();
  await expect(dice).toHaveCount(0);
  await page.evaluate(() => {
    const store = globalThis.__MAHJONG_TEST_GET_STATE__!();
    const state = store.state!;
    store.setState({
      ...state,
      phase: 'resolved',
      lastResult: {
        kind: 'win',
        winner: 0,
        from: 0,
        tile: state.hands[0][0]!,
        selfDraw: true,
        faan: 3,
        breakdown: [],
      },
    });
  });
  const sizes = [
    { width: 320, height: 568 },
    { width: 568, height: 320 },
  ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    const stamp = page.getByTestId('win-stamp');
    await expect(stamp).toHaveCount(1);
    await expect(stamp).toBeInViewport({ ratio: 1 });
    await expect(stamp).toHaveCSS('animation-name', 'none');
    await expect(page.getByRole('button', { name: 'Start next hand' })).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByTestId('result-save-replay')).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => {
        const heading = await page.getByTestId('winner-heading').boundingBox();
        const seal = await stamp.boundingBox();
        const row = await page.getByTestId('winning-hand').boundingBox();
        return (
          !!heading &&
          !!seal &&
          !!row &&
          heading.x + heading.width <= seal.x &&
          seal.y + seal.height <= row.y &&
          row.height <= 38 &&
          row.x + row.width <= size.width
        );
      })
      .toBe(true);
  }
  // Model a new seed and dealer roll without asking the game to advance
  // from a synthetic win.
  await page.evaluate(() => {
    const store = globalThis.__MAHJONG_TEST_GET_STATE__!();
    const state = store.state!;
    store.setState({
      ...state,
      seed: state.seed + 1,
      phase: 'turn',
      lastResult: undefined,
      openingRolls: { fullRoll: false, breakPosition: 10, dice: { [state.dealer]: [5, 5] } },
    });
  });
  const shuffle = page.getByTestId('shuffle-pill');
  await expect(dice.getByTestId('shuffle-pill')).toBeInViewport({ ratio: 1 });
  await dice.click();
  await expect(dice).toHaveCount(0);
  for (const size of sizes) {
    await page.setViewportSize(size);
    await expect(shuffle).toBeInViewport({ ratio: 1 });
    await expect(shuffle).toHaveCSS('pointer-events', 'none');
    await expect
      .poll(async () => {
        const box = await shuffle.boundingBox();
        return !!box && box.y > size.height / 3 && box.y + box.height < (size.height * 2) / 3;
      })
      .toBe(true);
  }
});
