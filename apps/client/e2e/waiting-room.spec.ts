import { expect, hermeticTest as test } from './_helpers';
import { startTestServer } from './test-server/server.js';

// Keep the fullscreen offer present. Dismissing it during setup can hide
// an overlap with the invitation controls in the smallest waiting rooms.
test.use({ hasTouch: true, viewport: { width: 740, height: 360 } });

for (const renderer of ['3d', 'classic'] as const) {
  test(`${renderer} room keeps invite and fullscreen taps separate across rotation`, async ({
    page,
  }) => {
    const server = await startTestServer(0);
    try {
      await page.addInitScript((renderer) => {
        const g = globalThis as { __MAHJONG_TEST_RENDERER__?: string };
        g.__MAHJONG_TEST_RENDERER__ = renderer;
        localStorage.setItem('mahjong.playerId', 'phone-host');
        localStorage.setItem('mahjong.displayName', '東風竹韻');
        localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: 'zh-HK', renderer }));
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (value: string) => sessionStorage.setItem('copied', value) },
        });
      }, renderer);
      const url = encodeURIComponent(`ws://127.0.0.1:${server.port}`);
      await page.goto(`/?serverUrl=${url}`);
      await page.getByLabel('房號').fill('TESTC');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('加入對局').tap();
      await expect(page.getByTestId(renderer === '3d' ? 'lobby-3d' : 'lobby-glass')).toBeVisible();
      const offer = page.getByTestId('fullscreen-prompt');
      const enter = button('進入全螢幕');
      const dismiss = button('關閉全螢幕提示');
      const invite = button('複製邀請連結');
      const code = button('複製房號 TESTC');
      for (const viewport of [
        { width: 740, height: 360 },
        { width: 568, height: 320 },
      ]) {
        await page.setViewportSize(viewport);
        await expect(offer).toHaveCount(1);
        for (const control of [invite, code, enter, dismiss]) {
          await expect(control).toBeInViewport({ ratio: 1 });
          await expect
            .poll(() =>
              control.evaluate((el) => {
                const { left, right, top, bottom, height, width } = el.getBoundingClientRect();
                const hits = (x: number, y: number) => el.contains(document.elementFromPoint(x, y));
                return (
                  height >= 44 &&
                  width >= 44 &&
                  hits(left + width / 2, top + height / 2) &&
                  hits(left + 9, top + 9) &&
                  hits(right - 9, bottom - 9)
                );
              }),
            )
            .toBe(true);
        }
      }
      await invite.tap();
      await expect
        .poll(() => page.evaluate(() => sessionStorage.getItem('copied')))
        .toMatch(/^https?:\/\/.*TESTC/);
      await expect(offer).toBeVisible();
      await dismiss.tap();
      await expect(offer).toHaveCount(0);
      await code.tap();
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('copied'))).toBe('TESTC');
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(offer).toHaveCount(0);
      await expect(button('離開')).toBeInViewport();
      await page.setViewportSize({ width: 740, height: 360 });
      await expect(offer).toHaveCount(1);
      await expect(enter).toBeInViewport({ ratio: 1 });
    } finally {
      await page.close();
      await server.close();
    }
  });
}
