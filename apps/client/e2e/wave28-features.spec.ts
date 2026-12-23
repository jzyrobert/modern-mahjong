import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 28 user-facing features (PR #561):
 *   1. Community Replays `"Load more"` pagination, deduplication, total count
 *      indicator (`community-replays-count`), and search filter offset reset:
 *      stubs `GET /replays` with page 1 (`offset=0`, 12 items, `totalCount: 15`,
 *      `hasMore: true`), page 2 (`offset=12`, 3 new items + 1 overlapping ID
 *      from page 1 to verify deduplication, `totalCount: 15`, `hasMore: false`),
 *      and a filtered search query (`q=dragon`, `offset=0`), asserting exact
 *      row counts, count labels, button lifecycle, and zero console/page errors.
 *   2. Community Replays `"Load more"` error recovery:
 *      verifies a transient `500` on page 2 preserves the loaded page 1 rows,
 *      surfaces the inline retry error, and cleanly appends page 2 on retry.
 */

interface StubReplayItem {
  id: string;
  title: string;
  createdAt: number;
  views: number;
  sizeBytes: number;
  handsCount: number;
  maxFaan: number;
  mode: 'online' | 'solo' | 'lan';
}

function makeReplayItem(n: number, overrides?: Partial<StubReplayItem>): StubReplayItem {
  return {
    id: `w28replay_${String(n).padStart(2, '0')}`,
    title: `Community Match #${n}`,
    createdAt: 1_740_000_000_000 - n * 60_000,
    views: 50 - n,
    sizeBytes: 18_432,
    handsCount: 4,
    maxFaan: n % 2 === 0 ? 6 : 3,
    mode: 'online',
    ...overrides,
  };
}

const PAGE_1_ITEMS: StubReplayItem[] = Array.from({ length: 12 }, (_, i) => makeReplayItem(i + 1));

// Includes `w28replay_12` again intentionally to verify order-preserving deduplication.
const PAGE_2_ITEMS: StubReplayItem[] = [
  makeReplayItem(12),
  makeReplayItem(13),
  makeReplayItem(14),
  makeReplayItem(15),
];

const SEARCH_ITEMS: StubReplayItem[] = [
  makeReplayItem(101, { id: 'w28dragon_01', title: 'Dragon Flush Finale', maxFaan: 8 }),
  makeReplayItem(102, { id: 'w28dragon_02', title: 'Dragon Thirteen Orphans', maxFaan: 10 }),
];

test.describe('Wave 28 features: Community Replays pagination & total count', () => {
  test('Community Replays paginates with Load more, deduplicates overlaps, and resets offset on search', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    const requests: Array<{ q: string; offset: number }> = [];
    await page.route('**/replays*', async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.continue();
        return;
      }
      const url = new URL(route.request().url());
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const offset = Number(url.searchParams.get('offset') ?? '0');
      requests.push({ q, offset });

      if (q === 'dragon') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            replays: SEARCH_ITEMS,
            totalCount: SEARCH_ITEMS.length,
            hasMore: false,
          }),
        });
        return;
      }

      if (offset === 0) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            replays: PAGE_1_ITEMS,
            totalCount: 15,
            hasMore: true,
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          replays: PAGE_2_ITEMS,
          totalCount: 15,
          hasMore: false,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    await page.getByRole('tab', { name: 'Community' }).click();

    const countLabel = page.getByTestId('community-replays-count');
    const loadMoreBtn = page.getByTestId('community-replays-load-more');
    const rows = page.locator(
      '[data-testid^="community-replay-"]:not([data-testid="community-replay-controls"])',
    );

    // Page 1: 12 of 15 shown, Load more button visible.
    await expect(countLabel).toHaveText('Showing 12 of 15', { timeout: 10_000 });
    await expect(rows).toHaveCount(12);
    await expect(loadMoreBtn).toBeVisible();
    await expect(loadMoreBtn).toHaveText('Load more');

    // Click Load more -> fetches offset=12, deduplicates overlapping w28replay_12, reaches 15 of 15.
    await loadMoreBtn.click();
    await expect(countLabel).toHaveText('Showing 15 of 15', { timeout: 10_000 });
    await expect(rows).toHaveCount(15);
    await expect(page.getByTestId('community-replay-w28replay_12')).toHaveCount(1);
    await expect(page.getByTestId('community-replay-w28replay_15')).toBeVisible();
    await expect(loadMoreBtn).toHaveCount(0);
    expect(requests.some((r) => r.q === '' && r.offset === 12)).toBe(true);

    // Typing a search query resets offset to 0 and updates the filtered count cleanly.
    const searchInput = page.getByTestId('community-search-input');
    await searchInput.fill('dragon');
    await expect(countLabel).toHaveText('Showing 2 of 2', { timeout: 10_000 });
    await expect(rows).toHaveCount(2);
    await expect(page.getByTestId('community-replay-w28dragon_01')).toBeVisible();
    await expect(page.getByTestId('community-replay-w28dragon_02')).toBeVisible();
    await expect(loadMoreBtn).toHaveCount(0);

    const searchReq = requests.find((r) => r.q === 'dragon');
    expect(searchReq).toBeDefined();
    expect(searchReq?.offset).toBe(0);

    expect(errors).toEqual([]);
  });

  test('Community Replays Load more preserves existing rows on transient error and recovers on retry', async ({
    page,
  }) => {
    const unexpectedErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('500')) {
        unexpectedErrors.push(m.text());
      }
    });
    page.on('pageerror', (e) => unexpectedErrors.push(String(e)));

    let page2Attempts = 0;
    await page.route('**/replays*', async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.continue();
        return;
      }
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get('offset') ?? '0');

      if (offset === 0) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            replays: PAGE_1_ITEMS,
            totalCount: 15,
            hasMore: true,
          }),
        });
        return;
      }

      page2Attempts += 1;
      if (page2Attempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'transient failure' }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          replays: PAGE_2_ITEMS,
          totalCount: 15,
          hasMore: false,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    await page.getByRole('tab', { name: 'Community' }).click();

    const countLabel = page.getByTestId('community-replays-count');
    const loadMoreBtn = page.getByTestId('community-replays-load-more');
    const rows = page.locator(
      '[data-testid^="community-replay-"]:not([data-testid="community-replay-controls"])',
    );

    await expect(countLabel).toHaveText('Showing 12 of 15', { timeout: 10_000 });
    await expect(rows).toHaveCount(12);

    // First Load more fails -> preserves page 1 rows and displays inline error.
    await loadMoreBtn.click();
    await expect(page.getByText('Could not load community replays (HTTP 500).')).toBeVisible({
      timeout: 10_000,
    });
    await expect(rows).toHaveCount(12);
    await expect(loadMoreBtn).toBeVisible();

    // Retry succeeds -> appends deduplicated remaining rows and clears error.
    await loadMoreBtn.click();
    await expect(countLabel).toHaveText('Showing 15 of 15', { timeout: 10_000 });
    await expect(rows).toHaveCount(15);
    await expect(page.getByText('Could not load community replays (HTTP 500).')).toHaveCount(0);
    await expect(loadMoreBtn).toHaveCount(0);

    expect(unexpectedErrors).toEqual([]);
  });
});
