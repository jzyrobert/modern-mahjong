import type { Locator, Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';
import { setupThreeTableHooks, startSolo, waitForDealSettled } from './_helpers-three-table';

setupThreeTableHooks();

/** Switches the language, and reads how many tiles the two walls have left. */
const setLocale = (page: Page, locale: string) =>
  page.evaluate((to) => {
    const store = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => {
          setSettings: (patch: { locale: string }) => void;
          state: { wall: unknown[]; deadWall: unknown[] };
        };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    store.setSettings({ locale: to });
    return [store.state.wall.length, store.state.deadWall.length] as const;
  }, locale);

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [412, 700],
] as const) {
  test(`the chrome of an upright phone fits 84 px, in reach and in line (${width}×${height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);

    const button = (name: RegExp) => page.getByRole('button', { name });
    /** The row's buttons are full targets, on screen, and never touch. */
    const checkRow = async (buttons: Locator[]) => {
      const boxes = [];
      for (const b of buttons) boxes.push((await b.boundingBox())!);
      for (const [i, b] of boxes.entries()) {
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.y).toBeGreaterThanOrEqual(4);
        expect(b.y + b.height).toBeLessThanOrEqual(48.5);
        expect(b.x + b.width).toBeLessThanOrEqual(width - 12 + 0.5);
        const before = boxes[i - 1];
        if (before) expect(b.x - (before.x + before.width)).toBeGreaterThanOrEqual(7.5);
      }
    };
    const players = button(/^Open players panel/);
    const usual = [button(/^Settings$/), button(/^Open menu$/)];
    await checkRow([players, ...usual]);

    const strip = page.getByTestId('seat-strip');
    const readStrip = () =>
      strip.evaluate((el) => {
        const box = (e: Element) => {
          const r = e.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        };
        return { strip: box(el), cells: Array.from(el.children, box) };
      });
    const cellW = (width - 24 - 2 * (width < 360 ? 4 : 8)) / 3;
    const checkCells = (cells: Awaited<ReturnType<typeof readStrip>>['cells']) => {
      expect(cells).toHaveLength(3);
      const [left, far, right] = cells as [
        (typeof cells)[number],
        (typeof cells)[number],
        (typeof cells)[number],
      ];
      for (const c of cells) {
        expect(c.top).toBeCloseTo(48, 0);
        expect(c.bottom).toBeCloseTo(80, 0);
        expect(c.right - c.left).toBeLessThanOrEqual(cellW + 0.5);
      }
      expect(left.left).toBeCloseTo(12, 0);
      expect((far.left + far.right) / 2).toBeCloseTo(width / 2, 0);
      expect(right.right).toBeCloseTo(width - 12, 0);
      expect(far.left).toBeGreaterThan(left.right);
      expect(right.left).toBeGreaterThan(far.right);
    };
    checkCells((await readStrip()).cells);

    await page.getByRole('button', { name: 'Zoom into the discards' }).click();
    await expect(strip).toHaveAttribute('data-zoom-bar', 'true');
    // The discards have the same name while zoomed.
    const exit = page.getByTestId('river-zoom-exit').and(button(/^Show the full table$/));
    await checkRow([players, exit, ...usual]);
    const zoomed = await readStrip();
    expect(zoomed.strip).toEqual({ left: 0, right: width, top: 0, bottom: 84 });
    checkCells(zoomed.cells);

    // The Chinese counts are longer. They fit too, whole and read out in full.
    for (const [locale, players, menu, unit, left, wall] of [
      ['zh-HK', '開啟玩家列表', '開啟選單', '隻', '餘', '牌牆餘'],
      ['zh-Hans', '打开玩家列表', '打开菜单', '张', '剩', '牌墙剩'],
    ] as const) {
      const [live, dead] = await setLocale(page, locale);
      const pill = page.getByRole('button', { name: `${players}，${wall} ${live} ${unit}` });
      await expect(pill.getByLabel(`${wall} ${live} ${unit}`, { exact: true })).toHaveText(
        `${left}${live}${unit}`,
      );
      await expect(pill.getByLabel(`牌尾 ${dead} ${unit}`, { exact: true })).toHaveText(
        `· 牌尾${dead}${unit}`,
      );
      await checkRow([
        pill,
        page.getByTestId('river-zoom-exit'),
        page.getByTestId('open-settings'),
        page.getByRole('button', { name: menu, exact: true }),
      ]);
      // Nothing in the pill runs out of it.
      expect(await pill.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    }
    await setLocale(page, 'en');

    // The tray's ground starts under the held hand and ends with the screen.
    const ground = (await page.getByTestId('tray-ground').boundingBox())!;
    const handBottom = await page
      .getByTestId('own-hand-tile')
      .evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().bottom)));
    expect(ground.y).toBeGreaterThanOrEqual(handBottom - 1);
    expect(ground.y + ground.height).toBeCloseTo(height, 0);

    // Zooming out, the far rail is never behind the names without a ground.
    await page.evaluate(() => {
      const g = globalThis as { __grounds?: boolean[] };
      const seen: boolean[] = [];
      g.__grounds = seen;
      const frame = () => {
        if (g.__grounds !== seen) return;
        seen.push(document.querySelector('[data-testid="header-ground"]') !== null);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await page.getByTestId('river-zoom-exit').click();
    await expect(page.getByTestId('header-ground')).toHaveCount(0);
    await expect(page.getByTestId('tray-ground')).toHaveCount(0);
    await page.waitForTimeout(500);
    const seen = await page.evaluate(() => (globalThis as { __grounds?: boolean[] }).__grounds!);
    // On until it goes, once, and not back.
    expect(seen[0]).toBe(true);
    expect(seen.filter((on, i) => i > 0 && on !== seen[i - 1])).toEqual([false]);
    expect(errors, 'console / page errors').toEqual([]);
  });
}
