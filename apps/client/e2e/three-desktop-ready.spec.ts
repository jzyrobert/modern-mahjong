import { expect, hermeticTest as test } from './_helpers';
import { FULLEST, fullestOffer, readyToDraw, saveSoloMatch } from './_helpers-claims';
import {
  type Box,
  handTileBoxes,
  overlaps,
  setupThreeTableHooks,
  waitForDealSettled,
} from './_helpers-three-table';

setupThreeTableHooks();

/** Desktop's footer holds all of a ready player's controls side by side. */
for (const locale of ['en', 'zh-HK'] as const) {
  for (const [width, height, sorts] of [
    [820, 650, false],
    [960, 600, null],
    [1280, 800, true],
  ] as const) {
    for (const moment of ['draw', 'claim'] as const) {
      test(`desktop ${width}×${height}, ${locale}: nothing covers a ready player's ${moment}`, async ({
        page,
      }) => {
        await page.addInitScript((settings) => {
          localStorage.setItem('mj.settings.v1', settings);
          // The seat badge grows with the name, and a short random one leaves
          // room for the sort buttons on the narrowest table.
          localStorage.setItem('mahjong.displayName', 'Bright Sparrow');
        }, JSON.stringify({ locale }));
        await saveSoloMatch(page, moment === 'draw' ? readyToDraw() : fullestOffer(true));
        await page.setViewportSize({ width, height });
        await page.goto('/match?solo=1');
        const ready = page.getByTestId('ready-hand-badge');
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await waitForDealSettled(page);

        const answers = page.getByTestId('claim-bar').getByRole('button');
        const controls =
          moment === 'draw' ? page.getByTestId('turn-chip') : page.getByTestId('claim-bar');
        await expect(controls).toBeVisible();
        if (moment === 'claim') await expect(answers).toHaveCount(FULLEST.length);
        const sort = page.locator('fieldset');
        if (sorts !== null) await expect(sort).toHaveCount(sorts ? 1 : 0);

        await expect(async () => {
          const parts: [string, Box][] = [];
          for (const [name, part] of [
            ['ready', ready],
            ['seat', page.locator('[data-seat-badge="you"]')],
            [moment, controls],
            ['sort', sort],
          ] as const) {
            if (await part.count()) parts.push([name, (await part.boundingBox())!]);
          }
          const tiles = await handTileBoxes(page);
          for (const [i, [name, box]] of parts.entries()) {
            expect(box.x, name).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width, name).toBeLessThanOrEqual(width);
            expect(box.y + box.height, name).toBeLessThanOrEqual(height);
            for (const [other, at] of parts.slice(i + 1))
              expect(overlaps(box, at), `${name} over ${other}`).toBe(false);
            if (name !== 'seat')
              expect(
                tiles.some((tile) => overlaps(tile, box)),
                `${name} over the hand`,
              ).toBe(false);
          }
          const buttons = moment === 'claim' ? answers : controls;
          for (const button of await buttons.all()) {
            const onTop = await button.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return el.contains(
                document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
              );
            });
            expect(onTop, 'a click lands on it').toBe(true);
          }
        }).toPass({ timeout: 15_000 });
      });
    }
  }
}
