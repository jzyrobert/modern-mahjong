import { expect, test } from './_helpers';

test('calculator separates shape, self-draw and discard eligibility at three faan', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/calculator?h=123m456p789s45s88p&min=3');
  const notation = page.getByTestId('calculator-notation-input');
  const waits = page.getByTestId('calculator-mode-waiting');
  await expect(page.getByTestId('calculator-tenpai-grade')).toHaveText(
    'Strong · 8 unseen · Self-draw only',
  );
  await expect(waits.getByText('4 unseen · Self-draw only', { exact: true })).toHaveCount(2);
  await expect(waits.getByText('Discard win 2 · Self-draw 3', { exact: true })).toHaveCount(2);

  await notation.fill('[345s]123m456p45s88p');
  await expect(page.getByTestId('calculator-tenpai-grade')).toHaveText('Below min faan · 0/7');
  await expect(waits.getByText(/unseen · Below min faan/)).toHaveCount(2);

  // Two East winds qualify. The two eights complete the shape but miss the minimum.
  await notation.fill('123m456p789sEE88p9p');
  const odds = page.getByTestId('calculator-draw-prob');
  await expect(odds).toContainText('1.6% · 2/122');
  await expect(odds.getByText('2 unseen · Below min faan')).toBeVisible();
  await expect(page.getByRole('radio', { name: /2\/4 tiles · Only some qualify/ })).toBeChecked();

  await notation.fill('[789s][456p][123m]45mEE9p');
  await page.getByRole('radio', { name: /Below min faan/ }).click();
  await expect(odds).toContainText('0.0% · 0/122');
  expect(await odds.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(odds.getByText('Win', { exact: true })).toHaveCount(0);
  await expect(odds.getByText(/unseen · Below min faan/)).toHaveCount(2);
  for (const card of await odds.getByTestId(/^scoring-wait-/).all()) {
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

/**
 * End-to-end coverage for Wave 27 user-facing features (PR #558):
 *   1. `/calculator` Tenpai Quality Grade badge (`calculator-tenpai-grade`):
 *      verifies an elite 9-way wait (`1112345678999m`), a strong ryanmen wait
 *      (`123m456p789s23mCC`), a weak 2-out wait (`[234m][234m]13m567pEE`), and
 *      a dead 0-out wait (`[234m][234m][234m][567p]2m`) each render the exact
 *      tier + live outs count, while a non-tenpai hand omits the badge.
 *   2. Match `TenpaiPreview` (`tenpai-grade-badge`, `tenpai-grade-callout`) &
 *      `CoachingHintBar` (`coaching-tenpai-grade`):
 *      injects deterministic tenpai & 1-discard-to-tenpai hands into a solo
 *      match, asserting Strong & Dead badges + dead-wait callout in
 *      `TenpaiPreview` and the inline Tenpai Quality chip in `CoachingHintBar`
 *      with zero console or page errors.
 */

test.describe('Wave 27 features: Tenpai Quality Grade badges in /calculator & Match', () => {
  test('/calculator renders Elite, Strong, Weak, and Dead tenpai quality grade badges', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });

    // Elite 9-way Nine Gates wait (23 unseen outs).
    await page.goto('/calculator?h=1112345678999m');
    const gradeBadge = page.getByTestId('calculator-tenpai-grade');
    await expect(gradeBadge).toBeVisible({ timeout: 15_000 });
    await expect(gradeBadge).toHaveText('Elite · 23 unseen');

    // Strong ryanmen wait (7 unseen outs: 3x 1m + 4x 4m).
    const notationInput = page.getByTestId('calculator-notation-input');
    await notationInput.fill('123m456p789s23mCC');
    await expect(gradeBadge).toHaveText('Strong · 7 unseen');

    // Weak kanchan wait with 2 copies already locked in exposed melds (2 unseen outs).
    await notationInput.fill('[234m][234m]13m567pEE');
    await expect(gradeBadge).toHaveText('Weak · 2 unseen');

    // Dead tanki wait with all 4 copies of 2m accounted for across melds + hand (0 unseen outs).
    await notationInput.fill('[234m][234m][234m][567p]2m');
    await expect(gradeBadge).toHaveText('Dead · 0 unseen');

    // Non-tenpai 1-shanten hand omits the tenpai quality grade badge.
    await notationInput.fill('123m456p789s23m9sC');
    await expect(gradeBadge).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Match TenpaiPreview & CoachingHintBar render Tenpai Quality Grade badges & dead-wait callout', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.addInitScript((seed) => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
    }, 5);

    await page.route('**/lobbies/summary', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          openLobbies: 0,
          activeMatches: 0,
          totalPlayers: 0,
          totalViewers: 0,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 850 });
    await page.goto('/');

    // Enable Solo practice hints from Lobby Settings so CoachingHintBar renders on turn.
    await page.getByTestId('lobby-settings-button').click();
    const panel = page.getByTestId('settings-panel');
    await expect(panel).toBeVisible();
    await page.getByTestId('toggle-practice-hints').locator('input[type="checkbox"]').click();
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await expect(page.getByText(/\d+ tiles/)).toBeVisible({ timeout: 15_000 });
    // With __MAHJONG_TEST_SEED__ = 5, seat 0 is dealer so the engine settles on
    // our turn (bots stay idle while we inject deterministic store states).
    await expect(page.getByTestId('coaching-hint-bar')).toBeVisible({ timeout: 10_000 });

    // 1. Inject a 13-tile Strong ryanmen tenpai hand (123m 456p 789s 23m CC) and open TenpaiPreview.
    await page.evaluate(() => {
      const store = (
        globalThis as {
          __MAHJONG_TEST_GET_STATE__?: () => {
            state: Record<string, unknown> | null;
            setState: (s: unknown) => void;
          };
        }
      ).__MAHJONG_TEST_GET_STATE__?.();
      if (!store?.state) throw new Error('engine state not ready');
      const cur = store.state;
      const hands = { ...(cur.hands as Record<number, unknown[]>) };
      const s = (suit: 'man' | 'pin' | 'sou', rank: number, copy: 0 | 1 | 2 | 3 = 0) => ({
        kind: 'suit' as const,
        suit,
        rank,
        copy,
      });
      const h = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0) => ({
        kind: 'honor' as const,
        honor,
        copy,
      });
      hands[0] = [
        s('man', 1, 0),
        s('man', 2, 0),
        s('man', 3, 0),
        s('pin', 4, 0),
        s('pin', 5, 0),
        s('pin', 6, 0),
        s('sou', 7, 0),
        s('sou', 8, 0),
        s('sou', 9, 0),
        s('man', 2, 1),
        s('man', 3, 1),
        h('Z', 0),
        h('Z', 1),
      ];
      store.setState({
        ...cur,
        hands,
        melds: { 0: [], 1: [], 2: [], 3: [] },
        discards: { 0: [], 1: [], 2: [], 3: [] },
        phase: 'turn',
        turn: 1,
        hasDrawn: false,
      });
    });

    const readyBadge = page.getByTestId('ready-hand-badge');
    await expect(readyBadge).toBeVisible({ timeout: 5_000 });
    await readyBadge.click();

    await expect(page.getByTestId('tenpai-preview-modal')).toBeVisible();
    await expect(page.getByTestId('tenpai-grade-badge')).toHaveText('Strong · 7 unseen');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tenpai-preview-modal')).not.toBeVisible();

    // 2. Inject a 13-tile Dead tanki wait (3 copies of 2m already discarded) -> Dead badge + callout.
    await page.evaluate(() => {
      const store = (
        globalThis as {
          __MAHJONG_TEST_GET_STATE__?: () => {
            state: Record<string, unknown> | null;
            setState: (s: unknown) => void;
          };
        }
      ).__MAHJONG_TEST_GET_STATE__?.();
      if (!store?.state) throw new Error('engine state not ready');
      const cur = store.state;
      const hands = { ...(cur.hands as Record<number, unknown[]>) };
      const s = (suit: 'man' | 'pin' | 'sou', rank: number, copy: 0 | 1 | 2 | 3 = 0) => ({
        kind: 'suit' as const,
        suit,
        rank,
        copy,
      });
      hands[0] = [
        s('man', 4, 0),
        s('man', 5, 0),
        s('man', 6, 0),
        s('pin', 4, 0),
        s('pin', 5, 0),
        s('pin', 6, 0),
        s('sou', 7, 0),
        s('sou', 8, 0),
        s('sou', 9, 0),
        s('pin', 9, 0),
        s('pin', 9, 1),
        s('pin', 9, 2),
        s('man', 2, 0),
      ];
      store.setState({
        ...cur,
        hands,
        melds: { 0: [], 1: [], 2: [], 3: [] },
        discards: {
          0: [],
          1: [s('man', 2, 1), s('man', 2, 2), s('man', 2, 3)],
          2: [],
          3: [],
        },
        phase: 'turn',
        turn: 1,
        hasDrawn: false,
      });
    });

    await expect(readyBadge).toBeVisible({ timeout: 5_000 });
    await readyBadge.click();
    await expect(page.getByTestId('tenpai-preview-modal')).toBeVisible();
    await expect(page.getByTestId('tenpai-grade-badge')).toHaveText('Dead · 0 unseen');
    await expect(page.getByTestId('tenpai-grade-callout')).toContainText(
      'All copies of your winning tiles are visible',
    );
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tenpai-preview-modal')).not.toBeVisible();

    // 3. Inject a 14-tile own-turn hand 1 discard from Strong tenpai -> CoachingHintBar renders grade chip.
    await page.evaluate(() => {
      const store = (
        globalThis as {
          __MAHJONG_TEST_GET_STATE__?: () => {
            state: Record<string, unknown> | null;
            setState: (s: unknown) => void;
          };
        }
      ).__MAHJONG_TEST_GET_STATE__?.();
      if (!store?.state) throw new Error('engine state not ready');
      const cur = store.state;
      const hands = { ...(cur.hands as Record<number, unknown[]>) };
      const s = (suit: 'man' | 'pin' | 'sou', rank: number, copy: 0 | 1 | 2 | 3 = 0) => ({
        kind: 'suit' as const,
        suit,
        rank,
        copy,
      });
      const h = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0) => ({
        kind: 'honor' as const,
        honor,
        copy,
      });
      hands[0] = [
        s('man', 1, 0),
        s('man', 2, 0),
        s('man', 3, 0),
        s('pin', 4, 0),
        s('pin', 5, 0),
        s('pin', 6, 0),
        s('sou', 7, 0),
        s('sou', 8, 0),
        s('sou', 9, 0),
        s('man', 2, 1),
        s('man', 3, 1),
        h('Z', 0),
        h('Z', 1),
        h('W', 0),
      ];
      store.setState({
        ...cur,
        hands,
        melds: { 0: [], 1: [], 2: [], 3: [] },
        discards: { 0: [], 1: [], 2: [], 3: [] },
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
      });
    });

    await expect(page.getByTestId('coaching-hint-bar')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('coaching-tenpai-grade')).toHaveText('Strong');
    await expect(page.getByTestId('coaching-hint-bar')).toContainText('Ready · 7 unseen');

    expect(errors).toEqual([]);
  });
});
