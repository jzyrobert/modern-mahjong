import { expect, test } from './_helpers';

/**
 * Regression lock for Match.tsx's self-draw (`canTsumo`) eligibility gate:
 *
 *   const tsumoFaan = useMemo(() => scoredTsumoFaan(tsumoState, tsumoSeat), ...);
 *   const canTsumo = tsumoFaan !== null;
 *
 * Previously `canTsumo` checked only `isWinning(...)` without gating on
 * `rules.faanMin`, enabling a "Declare win" CTA that the engine's
 * `declareWin` reducer rejected when below `faanMin`.
 */

const PORTRAIT = { width: 393, height: 852 };
const TEST_SEED = 5;

test('self-draw button is visible at faanMin threshold and hidden below it', async ({ page }) => {
  await page.setViewportSize(PORTRAIT);
  // Seed 5 makes seat 0 (the human user) the dealer so bots don't race the injected state.
  await page.addInitScript((seed) => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
  }, TEST_SEED);
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByText(/\d+ tiles/)).toBeVisible({ timeout: 10_000 });

  const injectWinningTurn = async (faanMin: 0 | 1 | 3 | 5, drewThisTurn: boolean) => {
    await page.evaluate(
      ({ minFaan, realDraw }) => {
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
        const rules = { ...(cur.rules as Record<string, unknown>), faanMin: minFaan };
        const hands = { ...(cur.hands as Record<number, unknown[]>) };
        const melds = { ...(cur.melds as Record<number, unknown[]>) };
        const discards = { ...(cur.discards as Record<number, unknown[]>) };

        const t = (suit: 'man' | 'pin' | 'sou', rank: number, copy = 0) => ({
          kind: 'suit' as const,
          suit,
          rank,
          copy,
        });

        // 234m 567m 234p 567s 8s8s -> 平和 (1) + 門前清 (1) + 自摸 (1) = 3 faan.
        hands[0] = [
          t('man', 2),
          t('man', 3),
          t('man', 4),
          t('man', 5),
          t('man', 6),
          t('man', 7),
          t('pin', 2),
          t('pin', 3),
          t('pin', 4),
          t('sou', 5),
          t('sou', 6),
          t('sou', 7),
          t('sou', 8, 0),
          t('sou', 8, 1),
        ];
        melds[0] = [];
        // Non-empty discard pile prevents 天糊/人糊 from inflating faan to 13+.
        discards[0] = [t('man', 1)];

        store.setState({
          ...cur,
          rules,
          hands,
          melds,
          discards,
          phase: 'turn',
          turn: 0,
          hasDrawn: true,
          drewThisTurn: realDraw,
        });
      },
      { minFaan: faanMin, realDraw: drewThisTurn },
    );
  };

  // At threshold (3 >= 3): self-draw CTA is present.
  await injectWinningTurn(3, true);
  await expect(page.getByRole('button', { name: 'Declare win (tsumo, 3 faan)' })).toBeVisible({
    timeout: 5_000,
  });

  // Below threshold (3 < 5): self-draw CTA is hidden.
  await injectWinningTurn(5, true);
  await expect(page.getByRole('button', { name: /Declare win/ })).not.toBeVisible({
    timeout: 5_000,
  });

  // Claim-entered turn (drewThisTurn: false) at threshold: self-draw CTA remains hidden.
  await injectWinningTurn(3, false);
  await expect(page.getByRole('button', { name: /Declare win/ })).not.toBeVisible({
    timeout: 5_000,
  });
});
