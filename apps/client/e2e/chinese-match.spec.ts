import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * Plays a solo match in Traditional Chinese and looks for English that was
 * left behind, in visible text and in the labels a screen reader gets.
 */

type TestGlobals = {
  __MAHJONG_TEST_SHUFFLE_MS__?: number;
  __MAHJONG_TEST_RENDERER__?: string;
  __MAHJONG_TEST_SEED__?: number;
  __MAHJONG_TEST_GET_STATE__?: () => {
    state: { hands: Record<number, unknown[]>; seed: number };
    lobby: { players: { displayName: string }[] } | null;
    setState: (state: unknown) => void;
  };
};

/** Words that are the same in both languages, and the titles of the lessons, which are in English. */
const SHARED =
  /WebGL2|Wi-Fi|Modern Mahjong|English|Yaku|Esc|M 和 W|1M–9S、E\/S\/W\/N、C\/F\/B|^教學：.*|^開啟「.*/g;
/** A word, or the code of a tile: `6m`, `Z`. */
const ENGLISH = /[A-Za-z]{2,}|(?<![A-Za-z])(\d[mps]|[ESWNZFB])(?![A-Za-z])/;

async function leftoverEnglish(page: Page): Promise<string[]> {
  const texts = await page.evaluate(() => {
    const names =
      (globalThis as TestGlobals)
        .__MAHJONG_TEST_GET_STATE__?.()
        .lobby?.players.map((p) => p.displayName) ?? [];
    // Avatars show two letters of a name: "Lucky Fish" is LF.
    const avatars = new Set(
      names.flatMap((name) => {
        const words = name.split(/\s+/);
        return [words.map((w) => w[0]).join(''), name.slice(0, 2)].map((s) => s.toUpperCase());
      }),
    );
    const found = { text: new Set<string>(), labels: new Set<string>() };
    const add = (kind: keyof typeof found, text: string | null | undefined) => {
      let rest = text ?? '';
      if (avatars.has(rest)) return;
      for (const name of names)
        rest = rest.replaceAll(name, '').replaceAll(name.split(' ')[0] ?? name, '');
      if (rest.trim()) found[kind].add(rest.trim());
    };
    const visible = (el: Element | null) => el?.checkVisibility({ opacityProperty: true }) ?? false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      if (el && !el.closest('script,style,noscript') && visible(el))
        add('text', walker.currentNode.nodeValue);
    }
    for (const el of Array.from(document.querySelectorAll('[aria-label],[placeholder],[title]')))
      if (visible(el))
        for (const name of ['aria-label', 'placeholder', 'title'])
          add('labels', el.getAttribute(name));
    return { text: [...found.text], labels: [...found.labels] };
  });
  return [
    ...texts.text.filter((text) => ENGLISH.test(text.replace(SHARED, ''))),
    // `Tile` labels its picture with the tile's code.
    ...texts.labels.filter((text) => /[A-Za-z]{2,}/.test(text.replace(SHARED, ''))),
  ];
}

for (const [renderer, width, height] of [
  ['classic', 1280, 800],
  ['3d', 412, 906],
] as const)
  test(`${renderer} ${width}x${height}: a match in Chinese shows no English`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await page.addInitScript((value) => {
      const g = globalThis as TestGlobals;
      g.__MAHJONG_TEST_RENDERER__ = value;
      g.__MAHJONG_TEST_SEED__ = 5; // the player deals
      g.__MAHJONG_TEST_SHUFFLE_MS__ = 120_000;
      localStorage.setItem(
        'mj.settings.v1',
        JSON.stringify({ locale: 'zh-HK', animations: false, tutorialsCompleted: ['basics'] }),
      );
    }, renderer);
    const problems: string[] = [];
    const check = async (where: string) => {
      for (const text of await leftoverEnglish(page)) problems.push(`${where}: ${text}`);
    };

    await page.goto('/');
    await page.getByRole('button', { name: '開始練習' }).first().click();
    const start = page.getByRole('button', { name: '開始對局' });
    await expect(start).toBeVisible({ timeout: 20_000 });
    await check('waiting room');
    await start.click();
    await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
    const dice = page.getByTestId('dice-ceremony');
    await expect(dice).toBeVisible();
    await check('opening dice');
    await expect(dice).toBeHidden({ timeout: 20_000 });
    await check('table');

    for (const name of ['設定', '牌局記錄', '牌面圖鑑', '計番表']) {
      await page.getByLabel('開啟選單').click();
      const row = page.getByRole('button', { name }).last();
      await expect(row).toBeVisible();
      await check('menu');
      await row.click();
      await page.waitForTimeout(700);
      await check(name);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }

    await page.evaluate(() => {
      const store = (globalThis as TestGlobals).__MAHJONG_TEST_GET_STATE__?.();
      if (!store?.state) throw new Error('engine state not ready');
      store.setState({
        ...store.state,
        phase: 'resolved',
        scoreboard: { 0: -8, 1: 8, 2: 0, 3: 0 },
        lastResult: {
          kind: 'win',
          winner: 1,
          from: 0,
          selfDraw: false,
          tile: store.state.hands[1]?.[0],
          faan: 3,
          breakdown: [{ name: '對對和', english: 'All Triplets', faan: 3, tiles: [] }],
        },
      });
    });
    const breakdown = page.getByRole('button', { name: '檢視番種明細' });
    await expect(breakdown).toBeVisible({ timeout: 15_000 });
    await check('result');
    await breakdown.dispatchEvent('click');
    await page.waitForTimeout(700);
    await check('breakdown');

    await page.evaluate(() => {
      const store = (globalThis as TestGlobals).__MAHJONG_TEST_GET_STATE__?.();
      if (!store?.state) throw new Error('engine state not ready');
      store.setState({ ...store.state, seed: store.state.seed + 1 });
    });
    await expect(page.getByText(/^洗牌中/)).toBeVisible({ timeout: 10_000 });
    await check('shuffle');

    expect(problems).toEqual([]);
  });
