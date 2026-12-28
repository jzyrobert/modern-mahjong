import type { GameState, Tile } from '@mahjong/game-logic';
import type { Page } from '@playwright/test';
import { tileName } from '../src/i18n/tiles';
import { expect } from './_helpers';

/** Hands for a dealer who has yet to discard, each with something else for the coach to share space with. */
const HANDS = {
  plan: '1m,2m,4m,5m,7m,9m,2p,5p,E,E,S,Z,F,B',
  ready: '1m,2m,3m,4m,5m,6m,7m,8m,2p,3p,4p,E,E,9s',
  gang: '1m,1m,1m,1m,9p,9p,2p,3p,2s,3s,4s,5s,Z,F',
  gangs: '1m,1m,1m,1m,9p,9p,9p,9p,2s,3s,4s,5s,Z,F',
};

export type CoachedHand = keyof typeof HANDS;

const SUITS: Record<string, string> = { m: 'man', p: 'pin', s: 'sou' };

function handOf(codes: string): Tile[] {
  const copies = new Map<string, number>();
  return codes.split(',').map((code) => {
    const copy = copies.get(code) ?? 0;
    copies.set(code, copy + 1);
    const face =
      code.length === 2
        ? { kind: 'suit', suit: SUITS[code[1]!], rank: Number(code[0]) }
        : { kind: 'honor', honor: code };
    return { ...face, copy } as Tile;
  });
}

async function hold(page: Page, codes: string, minimum: GameState['rules']['faanMin'] = 0) {
  const hand = handOf(codes);
  await page.evaluate(
    ({ dealt, minimum }) => {
      const game = (
        globalThis as unknown as {
          __MAHJONG_TEST_GET_STATE__: () => {
            state: GameState;
            setState: (state: GameState) => void;
          };
        }
      ).__MAHJONG_TEST_GET_STATE__();
      const { state } = game;
      game.setState({
        ...state,
        hands: { ...state.hands, 0: dealt },
        rules: { ...state.rules, faanMin: minimum },
      });
    },
    { dealt: hand, minimum },
  );
  const tiles = page.getByTestId('own-hand-tile');
  await expect(tiles).toHaveCount(14);
  await expect(tiles.and(page.getByLabel(tileName(hand[13]!, 'en'))).first()).toBeVisible();
}

/** Every text, button and tile that can be seen under the coach's bar, or that sticks out of it. */
const misplaced = (page: Page) =>
  page.getByTestId('coaching-hint-bar').evaluate((bar) => {
    const visible = (el: Element) => {
      let { left, top, right, bottom } = el.getBoundingClientRect();
      for (let up = el.parentElement; up; up = up.parentElement) {
        if (getComputedStyle(up).overflow === 'visible') continue;
        const clip = up.getBoundingClientRect();
        left = Math.max(left, clip.left);
        top = Math.max(top, clip.top);
        right = Math.min(right, clip.right);
        bottom = Math.min(bottom, clip.bottom);
      }
      return { left, top, right, bottom };
    };
    const box = bar.getBoundingClientRect();
    const found: string[] = [];
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
      found.push('the bar leaves the screen');
    }
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const speaks = Array.from(el.childNodes).some(
        (n) => n.nodeType === 3 && n.textContent?.trim(),
      );
      if (!speaks && !el.matches('button, [role="button"], [role="img"]')) continue;
      if (el.contains(bar) || !el.checkVisibility({ opacityProperty: true })) continue;
      const { left, top, right, bottom } = visible(el);
      if (right - left < 2 || bottom - top < 2) continue;
      const name = el.getAttribute('aria-label') ?? el.textContent ?? '';
      if (bar.contains(el)) {
        const inside =
          left >= box.left && top >= box.top && right <= box.right && bottom <= box.bottom;
        if (!inside) found.push(`sticks out: ${name}`);
      } else if (
        Math.min(right, box.right) - Math.max(left, box.left) > 1 &&
        Math.min(bottom, box.bottom) - Math.max(top, box.top) > 1
      ) {
        found.push(`covered: ${name}`);
      }
    }
    return found;
  });

/**
 * On a screen of this size the coach's bar has a place of its own, whatever it
 * has to say. With the hands in `away` it is not there at all.
 */
export async function expectCoachBarClear(
  page: Page,
  size: { width: number; height: number },
  away: CoachedHand[] = [],
  settle = async () => {},
) {
  await page.setViewportSize(size);
  const bar = page.getByTestId('coaching-hint-bar');
  for (const name of Object.keys(HANDS) as CoachedHand[]) {
    const message = `the ${name} hand at ${size.width}x${size.height}`;
    await hold(page, HANDS[name]);
    await settle();
    if (away.includes(name)) {
      await expect(bar, message).toHaveCount(0);
    } else {
      await expect(bar, message).toBeVisible();
      const count = bar.getByTestId('coach-count');
      if ((await count.count()) > 0) {
        await expect(count, message).toBeInViewport({ ratio: 0.99 });
      }
      await expect.poll(() => misplaced(page), { message, timeout: 20_000 }).toEqual([]);
    }
  }
}

export async function turnOnHints(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ practiceHints: true }));
  });
}

export async function expectCoachExplanation(page: Page, settle = async () => {}) {
  // Many faces are useful, so the unseen copies outnumber the wall draws.
  await hold(page, '9m,1p,4p,5p,5p,6p,8p,1s,3s,5s,7s,E,F,9s');
  await settle();
  const bar = page.getByTestId('coaching-hint-bar');
  const explain = bar.getByRole('button', { name: 'Explain this hint' });
  const snapshot = () =>
    page.evaluate(() => {
      const { state } = (
        globalThis as unknown as {
          __MAHJONG_TEST_GET_STATE__: () => { state: GameState };
        }
      ).__MAHJONG_TEST_GET_STATE__();
      return { hand: state.hands[0], wall: state.wall.length, discards: state.discards[0] };
    });
  const before = await snapshot();
  const badge = bar.getByTestId('coach-count');
  await expect(badge).toContainText('unseen');
  await expect(badge).toBeInViewport({ ratio: 0.99 });
  await expect(explain).toBeInViewport({ ratio: 1 });
  const helpBox = await explain.boundingBox();
  const closeBox = await bar.getByTestId('dismiss-coaching-hint').boundingBox();
  expect(helpBox!.width).toBeGreaterThanOrEqual(40);
  expect(helpBox!.x + helpBox!.width).toBeLessThan(closeBox!.x);
  await explain.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Explain this hint' });
  await expect(dialog).toBeInViewport({ ratio: 0.99 });
  await expect(dialog.getByTestId('coach-wall')).toContainText(`${before.wall} left in the wall`);
  const draws = await dialog.getByTestId('coach-useful-tiles').innerText();
  const count = Array.from(draws.matchAll(/×(\d+)/g)).reduce(
    (sum, match) => sum + Number(match[1]),
    0,
  );
  expect(count).toBeGreaterThan(before.wall);
  await expect(dialog.getByTestId('coach-unseen')).toContainText(`${count} useful copies unseen`);
  await page.keyboard.press('h');
  await page.keyboard.press('1');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(explain).toBeFocused();
  expect(await snapshot()).toEqual(before);

  // These tied discards leave different waits. Inspect both without touching a tile.
  await hold(page, '1m,2m,3m,4m,5m,6m,7m,8m,9m,2p,2p,2p,5p,5s');
  await settle();
  const tied = await snapshot();
  await explain.click();
  const options = dialog.getByRole('radiogroup', { name: 'Compare discards' });
  await expect(options.getByRole('radio', { name: '5 pin' })).toBeChecked();
  const useful = dialog.getByTestId('coach-useful-tiles');
  await expect(useful.getByRole('img', { name: '5 sou × 3' })).toBeVisible();
  await options.getByRole('radio', { name: '5 sou' }).click();
  await expect(options.getByRole('radio', { name: '5 sou' })).toBeChecked();
  await expect(useful.getByRole('img', { name: '5 pin × 3' })).toBeVisible();
  await expect(useful.getByRole('img', { name: '5 sou × 3' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await snapshot()).toEqual(tied);

  await hold(page, '1m,2m,3m,4p,5p,6p,7s,8s,9s,Z,Z,8p,8p,9p', 3);
  await settle();
  await explain.click();
  await expect(dialog.getByTestId('coach-unseen')).toHaveText('4 unseen copies');
  await expect(dialog.getByTestId('coach-scoring-waits')).toContainText(
    '2 unseen · Below min faan',
  );
  await expect(dialog.getByTestId('coach-scoring-waits')).toContainText(
    '2 unseen · Self-draw only',
  );
  await page.keyboard.press('Escape');
  await expect(explain).toBeFocused();
}
