import { expect, test } from './_helpers';

/**
 * The classic hero fan (`ScatteredTiles`) is centred in the hero band
 * the lobby measures under its title block (`HeroBandSlot`), so no
 * tile may reach the heading or the tagline (round-1 feedback: the
 * tagline ran across the tile tops on a phone).
 */
async function expectFanClearOfTitle(page: import('@playwright/test').Page): Promise<void> {
  const heading = await page.getByRole('heading', { name: 'Modern Mahjong' }).boundingBox();
  const tagline = await page.getByText(/^136 tiles/).boundingBox();
  if (!heading || !tagline) throw new Error('missing title boxes');
  const titleBottom = Math.max(heading.y + heading.height, tagline.y + tagline.height);
  await expect(page.getByTestId('hero-fan')).toBeAttached();
  const tiles = await page.getByTestId('hero-fan').evaluate((fan) =>
    Array.from(fan.children)
      .filter((c) => c.children.length > 0)
      .map((c) => (c.children[0] as HTMLElement).getBoundingClientRect().top),
  );
  expect(tiles.length).toBeGreaterThanOrEqual(7);
  for (const top of tiles) expect(top).toBeGreaterThanOrEqual(titleBottom + 8);
}

// Phone-width lobby uses `MobileLobby`'s app-bar + collapsed-row
// layout (see `apps/client/src/ui/menu/MobileLobby.tsx`). At this
// width Online + Practice are full-width primary cards and
// Tutorial / LAN / Replays share one line below them. The regression
// here is "no overlap, and the cards fill the content width" — the old
// #85 column-direction overlap bug stays covered.
test.describe('Lobby mode cards', () => {
  test('phone-width lobby stacks the primary cards above one line of three choices', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();
    await expect(page.getByRole('main').getByRole('contentinfo')).toHaveCount(0);

    // The cards rise into place one after another (`Reveal`), so on the way
    // they are not in line yet.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const cards = Array.from(document.querySelectorAll('[data-reveal]'));
          return (
            cards.length > 0 &&
            cards.every(
              (el) =>
                getComputedStyle(el).opacity === '1' &&
                el.getAnimations().every((a) => a.playState === 'finished'),
            )
          );
        }),
      )
      .toBe(true);

    // Every choice in the mobile lobby (two primary cards + three
    // secondary ones). `Practice vs bots` is a primary card
    // even though the subtitle is shorter than its desktop sibling.
    // Exact strings normalize the space between the visible row title
    // and its subtitle, which the spoken label also includes.
    const rowNames = [
      'Practice vs bots',
      'Online match',
      'Tutorial',
      'LAN / offline',
      'Replays',
    ] as const;
    const rows = await Promise.all(
      rowNames.map(async (name) => {
        const heading = page.getByText(name, { exact: true }).first();
        await expect(heading).toBeVisible();
        // Walk up to the nearest ancestor with a 12px border radius
        // — that's the PrimaryModeCard / SecondaryRow chrome on
        // mobile. (Desktop uses 16px; selecting 12px guarantees we
        // grab the mobile lobby's wrapper.)
        const handle = await heading
          .locator(
            'xpath=ancestor::*[contains(@style, "border-radius: 12px") or contains(@style, "border-radius:12px")][1]',
          )
          .first()
          .boundingBox();
        if (!handle) throw new Error(`No bounding box for row "${name}"`);
        return { name, ...handle };
      }),
    );

    const [practice, online, tutorial, lan, replays] = rows;
    if (!practice || !online || !tutorial || !lan || !replays) {
      throw new Error('rows array unexpectedly sparse');
    }

    // The primary cards are stacked, each as wide as the content column: 388 px
    // at this viewport, with 12 px of page padding on each side.
    expect(online.y, 'Online overlaps Practice').toBeGreaterThanOrEqual(
      practice.y + practice.height - 1,
    );
    for (const card of [practice, online]) {
      expect(card.width, `"${card.name}" too narrow (${card.width}px)`).toBeGreaterThan(320);
    }

    // The other three share one line below them, equally wide, and fill it.
    const line = [tutorial, lan, replays];
    for (const cell of line) {
      expect(cell.y, `"${cell.name}" overlaps Online`).toBeGreaterThanOrEqual(
        online.y + online.height - 1,
      );
      expect(Math.abs(cell.y - tutorial.y), `"${cell.name}" off the line`).toBeLessThanOrEqual(1);
      expect(
        Math.abs(cell.width - tutorial.width),
        `"${cell.name}" has another width`,
      ).toBeLessThanOrEqual(1);
      expect(cell.height, `"${cell.name}" too low to tap`).toBeGreaterThanOrEqual(44);
    }
    expect(lan.x, 'LAN overlaps Tutorial').toBeGreaterThanOrEqual(tutorial.x + tutorial.width);
    expect(replays.x, 'Replays overlaps LAN').toBeGreaterThanOrEqual(lan.x + lan.width);
    expect(replays.x + replays.width - tutorial.x).toBeGreaterThan(370);

    await expectFanClearOfTitle(page);
  });

  test('the title stays on one line between the usual phone widths', async ({ page }) => {
    const title = page.getByRole('heading', { name: 'Modern Mahjong' });
    await page.setViewportSize({ width: 412, height: 700 });
    await page.goto('/');
    await expect(title).toBeVisible();
    // Each is just short of a larger title, where a wide serif has least room.
    for (const [width, size] of [
      [328, 28],
      [338, 29],
      [357, 31],
    ] as const) {
      await page.setViewportSize({ width, height: 700 });
      // The size changes every time, so it shows that the page has caught up.
      await expect
        .poll(
          () =>
            title.evaluate((el) => {
              const { fontSize, lineHeight } = getComputedStyle(el);
              const lines = el.getBoundingClientRect().height / Number.parseFloat(lineHeight);
              return { size: Number.parseFloat(fontSize), lines: Math.round(lines) };
            }),
          { message: `${width} px` },
        )
        .toEqual({ size, lines: 1 });
    }
  });

  test('a phone held sideways has room for the label of every practice button', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await page.goto('/');
    const card = page.getByTestId('mode-practice');
    await expect(card.getByRole('button', { name: 'Play vs bots' })).toBeVisible();
    const squeezed = await card.evaluate((c) => {
      const holds = (outer: Element, inner: Element) => {
        const [o, i] = [outer.getBoundingClientRect(), inner.getBoundingClientRect()];
        return i.left >= o.left && i.right <= o.right && i.top >= o.top && i.bottom <= o.bottom;
      };
      return Array.from(c.querySelectorAll('[role="button"]'))
        .filter((button) => !holds(c, button) || !holds(button, button.firstElementChild!))
        .map((button) => button.textContent);
    });
    expect(squeezed).toEqual([]);
  });

  for (const locale of ['en', 'zh-HK', 'zh-Hans']) {
    test(`the top bar and the card texts fit at every width (${locale})`, async ({ page }) => {
      await page.addInitScript((l) => {
        localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: l }));
        localStorage.setItem('mahjong.displayName', 'Wilhelmina Featherstonehaugh');
      }, locale);
      await page.goto('/');
      const tall = [320, 360, 412, 481, 540, 600, 673, 716, 759, 760, 820, 1024];
      // Short enough for the fullscreen offer, which takes a place in the bar.
      const short = [540, 673, 915, 960];
      for (const [width, height] of [
        ...tall.map((w) => [w, 850] as const),
        ...short.map((w) => [w, 512] as const),
      ]) {
        await page.setViewportSize({ width, height });
        // The page lays itself out again a moment after the window changes.
        await expect
          .poll(
            () =>
              page.evaluate(() => {
                const bar = document.querySelector(
                  '[data-testid="lobby-header"], [data-testid="lobby-app-bar"]',
                );
                if (!bar) return ['waiting for the top bar'];
                const offScreen = Array.from(bar.querySelectorAll('button, input')).filter((el) => {
                  const box = el.getBoundingClientRect();
                  return box.width < 20 || box.left < 0 || box.right > innerWidth;
                });
                const cut = Array.from(
                  document.querySelectorAll('[data-testid^="mode-"] *'),
                ).filter(
                  (el) =>
                    getComputedStyle(el).textOverflow === 'ellipsis' &&
                    el.scrollWidth > el.clientWidth,
                );
                return [
                  bar.querySelectorAll('button, input').length >= 5,
                  document.documentElement.scrollHeight - innerHeight,
                  ...offScreen.map((el) => el.getAttribute('aria-label')),
                  ...cut.map((el) => el.textContent),
                ];
              }),
            { message: `${width}x${height}` },
          )
          .toEqual([true, 0]);
      }
    });
  }

  for (const [width, height] of [
    [320, 568],
    [568, 320],
  ] as const) {
    test(`the name and its pencil take taps over 44 px at ${width}x${height}`, async ({ page }) => {
      await page.addInitScript(() =>
        localStorage.setItem('mahjong.displayName', 'Wilhelmina Featherstonehaugh'),
      );
      await page.setViewportSize({ width, height });
      await page.goto('/');
      const name = page.getByRole('textbox', { name: 'Display name' });
      const pencil = page.getByRole('button', { name: 'Edit display name' });
      await expect(name).toBeVisible();
      /** Px along the row and the column through its middle where a tap reaches it. */
      const reach = (control: typeof name) =>
        control.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
          const count = (size: number, at: (n: number) => Element | null) =>
            Array.from({ length: size }, (_, n) => at(n + 0.5)).filter((hit) => el.contains(hit))
              .length;
          return {
            wide: count(innerWidth, (x) => document.elementFromPoint(x, cy)),
            tall: count(innerHeight, (y) => document.elementFromPoint(cx, y)),
          };
        });
      await expect.poll(async () => (await reach(name)).tall).toBeGreaterThanOrEqual(44);
      const pencilReach = await reach(pencil);
      expect(pencilReach.wide).toBeGreaterThanOrEqual(44);
      expect(pencilReach.tall).toBeGreaterThanOrEqual(44);

      const pill = (await name.locator('xpath=..').boundingBox())!;
      const field = (await name.boundingBox())!;
      const icon = (await pencil.boundingBox())!;
      expect(pill.height).toBeCloseTo(44, 1);
      // Room to type, and every other button of the bar keeps its own edges.
      expect((await reach(name)).wide).toBeGreaterThanOrEqual(44);
      const robbed = await name.evaluate((input) => {
        const bar = input.closest('[data-testid="lobby-header"], [data-testid="lobby-app-bar"]')!;
        return Array.from(bar.querySelectorAll('button, [role="button"]'))
          .filter((el) => !input.parentElement!.contains(el))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const y = r.top + r.height / 2;
            return [r.left + 1, r.right - 1].some(
              (x) => !el.contains(document.elementFromPoint(x, y)),
            );
          })
          .map((el) => el.getAttribute('aria-label'));
      });
      expect(robbed).toEqual([]);

      const blur = () => name.evaluate((el) => (el as HTMLElement).blur());
      // Just inside the edges of the areas, well off the text and the icon.
      for (const [x, y] of [
        [field.x + field.width / 2, pill.y + 2],
        [field.x + field.width / 2, pill.y + pill.height - 2],
        [icon.x - 3, icon.y + icon.height / 2],
        [icon.x + icon.width + 5, icon.y + icon.height / 2],
        [icon.x + icon.width / 2, pill.y + 2],
      ] as const) {
        await page.mouse.click(x, y);
        await expect(name, `tap at ${x}, ${y}`).toBeFocused();
        await blur();
        await expect(name).not.toBeFocused();
      }
      await page.mouse.click(field.x + field.width / 2, pill.y + 2);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('Wren');
      await expect(name).toHaveValue('Wren');
    });
  }

  test('sideways, the fullscreen offer covers no lobby button', async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Enter fullscreen' })).toBeVisible();
    for (const id of ['lobby-stats-button', 'lobby-settings-button']) {
      const button = (await page.getByTestId(id).boundingBox())!;
      const offer = (await page.getByRole('button', { name: 'Enter fullscreen' }).boundingBox())!;
      expect(button.x + button.width).toBeLessThanOrEqual(offer.x);
    }
  });

  test('no fullscreen offer in a browser that cannot do it', async ({ page }) => {
    await page.addInitScript(() => {
      Object.assign(Element.prototype, {
        requestFullscreen: undefined,
        webkitRequestFullscreen: undefined,
      });
    });
    await page.setViewportSize({ width: 667, height: 375 });
    await page.goto('/');
    await expect(page.getByTestId('lobby-settings-button')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enter fullscreen' })).toHaveCount(0);
  });

  test('cards lay out in rows at desktop width', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

    // The five cards (Online / Practice / Tutorial / LAN / Replays)
    // wrap into multiple rows on a 1280-wide viewport — `ModeGrid`
    // caps at maxWidth: 1080 with 28px side padding, leaving ~1024px
    // of content row, and each card's min-width is 280 + 14 gap, so
    // three cards fit per row. We assert the responsive contract
    // qualitatively: every card has a positive bounding box, and
    // the first three (Online / Practice / Tutorial) share the same
    // top row.
    const ys = await Promise.all(
      [/^Online match$/, /^Practice vs bots$/, /^Tutorial$/, /^LAN \/ offline$/, /^Replays$/].map(
        async (name) => {
          const heading = page.getByText(name, { exact: true }).first();
          const box = await heading.boundingBox();
          if (!box) throw new Error(`No bounding box for "${name}"`);
          return box.y;
        },
      ),
    );

    const [online, practice, tutorial] = ys;
    if (online === undefined || practice === undefined || tutorial === undefined) {
      throw new Error('expected card y-coordinates for the first row');
    }
    // Top row of three cards shares (close to) the same baseline y.
    expect(Math.abs(online - practice)).toBeLessThan(8);
    expect(Math.abs(practice - tutorial)).toBeLessThan(8);

    await expectFanClearOfTitle(page);
  });
});

test('a match code survives the phone breakpoint and the online actions stay aligned', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?join=ABCDE');
  const code = page.getByLabel('Match code');
  await expect(code).toHaveValue('ABCDE');
  await code.fill('bcdef');
  await expect(page.getByTestId('invite-query-hint')).toBeHidden();
  for (const [width, height] of [
    [1440, 900],
    [320, 568],
    [740, 360],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.getByTestId(width === 320 ? 'lobby-app-bar' : 'lobby-header')).toBeVisible();
    await expect(code).toHaveValue('BCDEF');
    const online = page.getByTestId('mode-online');
    const create = online.getByRole('button', { name: 'Create new match' });
    const browse = online.getByRole('button', { name: 'Browse open lobbies' });
    await expect
      .poll(async () => {
        const a = await create.boundingBox();
        const b = await browse.boundingBox();
        return a && b && Math.abs(a.y - b.y) < 2 && Math.abs(a.width - b.width) < 2;
      })
      .toBe(true);
  }
});
