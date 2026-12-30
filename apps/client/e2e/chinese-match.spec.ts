import type { Page } from '@playwright/test';
import { STEPS } from '../src/ui/learn/course';
import { expect, test } from './_helpers';

/**
 * Plays a solo match, a lesson and the beginner course in Traditional Chinese
 * and looks for English that was left behind, in visible text and in the labels
 * a screen reader gets.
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

/** Words that are the same in both languages. */
const SHARED = /WebGL2|Wi-Fi|Modern Mahjong|English|Yaku|Esc|M 和 W|1M–9S、E\/S\/W\/N、C\/F\/B/g;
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
      const menu = page.getByRole('dialog', { name: '選單', exact: true });
      const row = menu.getByRole('button', { name });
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

test('classic: the lesson lists and a lesson in Chinese show no English', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 906 });
  await page.addInitScript(() => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: 'zh-HK', animations: false }));
  });
  await page.goto('/');
  const lessons = page.getByTestId('mode-tutorial');
  await expect(lessons).toContainText('0/14 課 · 輕觸選一課');
  await lessons.click();
  await expect(page.getByText('已完成 0/14 課 · 左右掃看更多')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(lessons).toContainText('互動課程');
  expect(await lessons.innerText()).not.toMatch(/[A-Za-z]/);

  await page.getByRole('button', { name: '開始「13 計番入門」' }).click();
  const next = page.getByTestId('tutorial-next');
  await expect(next).toHaveText('知道了');
  await next.click();
  await expect(page.getByText('1 / 6 — 平糊（全部順子）')).toBeVisible();
  // The ring ends at this button, which it has to find whatever the button says.
  const breakdown = (await page.getByRole('button', { name: '檢視番種明細' }).boundingBox())!;
  await expect
    .poll(async () => {
      const ring = await page.getByTestId('tutorial-halo').boundingBox();
      return ring && Math.round(ring.y + ring.height - breakdown.y - breakdown.height);
    })
    .toBeGreaterThanOrEqual(0);
  const problems: string[] = [];
  while (await next.isVisible()) {
    problems.push(...(await leftoverEnglish(page)));
    await next.click();
  }
  await expect(page.getByRole('button', { name: '返回大廳' })).toBeVisible();
  problems.push(...(await leftoverEnglish(page)));
  expect(problems).toEqual([]);
});

test('the beginner course in Chinese shows no English', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: 'zh-HK' }));
  });
  await page.goto('/learn');
  const problems: string[] = [];
  const check = async (where: string) => {
    for (const text of await leftoverEnglish(page)) problems.push(`${where}: ${text}`);
  };

  for (const { id, correct } of STEPS) {
    await page.getByTestId(`course-option-${correct}`).click();
    await expect(page.getByTestId('course-feedback')).toBeVisible();
    await check(id);
    if (id === 'complete-hand-missing')
      await expect(page.getByText('三、四索', { exact: true })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, id).toBeLessThanOrEqual(0);
    await page.getByTestId('course-next').click();
  }
  await expect(page.getByTestId('course-start-hand')).toBeVisible();
  await check('summary');
  await page.getByTestId('course-chapters').click();
  await expect(page.getByTestId('course-step-0')).toBeVisible();
  await check('chapters');
  expect(problems).toEqual([]);
});
