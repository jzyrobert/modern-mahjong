import { expect, hermeticTest as test } from './_helpers';

for (const renderer of ['classic', '3d'] as const) {
  test(`${renderer} lessons keep all four rolls and the win explanation clear on a small phone`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.addInitScript((view) => {
      globalThis.__MAHJONG_TEST_RENDERER__ = view;
    }, renderer);
    const portrait = { width: 320, height: 568 };
    const landscape = { width: 568, height: 320 };
    const id = (name: string) => page.getByTestId(name);
    const next = id('tutorial-next');
    const halo = id('tutorial-halo');
    for (const lesson of ['basics', 'scoring-intro']) {
      await page.setViewportSize(portrait);
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
      await page.evaluate((name) => {
        (
          globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void }
        ).__MAHJONG_TEST_START_TUTORIAL__?.(name);
      }, lesson);
      if (lesson === 'scoring-intro') await next.click();
      await expect(next).toBeVisible();
      if (renderer === '3d') await expect(id('table-3d')).toBeVisible();
      else await expect(id('mobile-table-backdrop')).toBeAttached();
      const dice = lesson === 'basics';
      const target = dice ? id('dice-ceremony-glass') : id('winning-hand');
      if (dice) {
        await expect(id('dice-seat')).toHaveCount(4);
        await expect(target).not.toContainText('Tap anywhere to dismiss');
      }
      // Rotate a live lesson. The new caption must keep the complete
      // score (including the breakdown button) or all four pairs in view.
      for (const size of [portrait, landscape]) {
        await page.setViewportSize(size);
        await expect(next).toBeInViewport({ ratio: 1 });
        await expect(target).toBeInViewport({ ratio: 1 });
        await expect
          .poll(
            async () => {
              const card = await id('tutorial-card').boundingBox();
              const ring = await halo.boundingBox();
              if (!card || !ring) return false;
              const items = dice
                ? await id('dice-seat').all()
                : [target, page.getByRole('button', { name: 'View breakdown' })];
              if (items.length !== (dice ? 4 : 2)) return false;
              for (const item of items) {
                const box = await item.boundingBox();
                if (
                  !box ||
                  box.y < ring.y - 1 ||
                  box.y + box.height > ring.y + ring.height + 1 ||
                  box.x < ring.x - 1 ||
                  box.x + box.width > ring.x + ring.width + 1
                )
                  return false;
                if (
                  card.x < box.x + box.width &&
                  card.x + card.width > box.x &&
                  card.y < box.y + box.height &&
                  card.y + card.height > box.y
                )
                  return false;
              }
              return true;
            },
            { timeout: 15_000 },
          )
          .toBe(true);
      }
    }
  });
}
