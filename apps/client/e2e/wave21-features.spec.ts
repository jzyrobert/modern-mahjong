import { readFileSync } from 'node:fs';
import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 21 user-facing features (PR #534):
 *   1. Side-by-Side `"Why was the optimal discard better?"` Comparison in `/puzzle`:
 *      opens `/puzzle`, picks a non-optimal tile on a Best-Discard puzzle (advancing
 *      to the next random puzzle if the picked tile happened to be optimal), and
 *      asserts `puzzle-discard-compare` renders shanten, live ukeire, danger, and
 *      tactical comparison reasons with zero console or page errors.
 *   2. One-Tap Local `.json` Replay File Import (`import-local-replay-file`):
 *      exports a seeded replay via `download-local-replay`, clears localStorage so
 *      the library is empty, opens the Import modal, supplies the exported `.json`
 *      buffer via Playwright's `filechooser`, and verifies the imported replay row
 *      appears in the library cleanly with zero console or page errors.
 */

test.describe('Wave 21 features: /puzzle discard comparison & local .json replay import', () => {
  test('best-discard puzzle renders side-by-side "Why was the optimal discard better?" card', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });

    const handTiles = page.getByTestId('puzzle-hand').getByRole('button');
    await expect(handTiles).toHaveCount(14);

    const compareCard = page.getByTestId('puzzle-discard-compare');
    let foundSuboptimal = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      await handTiles.nth(attempt).click();
      await expect(page.getByTestId('puzzle-result')).toBeVisible();
      if (await compareCard.isVisible().catch(() => false)) {
        foundSuboptimal = true;
        break;
      }
      await page.getByRole('button', { name: 'Next random puzzle' }).click();
      await expect(page.getByTestId('puzzle-result')).not.toBeVisible();
    }

    expect(foundSuboptimal).toBe(true);
    await expect(compareCard).toBeVisible();
    await expect(
      compareCard.getByText('Why was the optimal discard better?', { exact: true }),
    ).toBeVisible();
    await expect(compareCard.getByText(/Shanten:\s*\d+\s*·\s*Live:\s*\d+/).first()).toBeVisible();
    await expect(compareCard.getByText(/Danger:/).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('local .json replay file import restores an exported replay into an empty library', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    // Seed a deterministic fixture replay and export its canonical JSON envelope.
    await page.evaluate(() => {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
      }
      const build = (
        globalThis as {
          __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
        }
      ).__MAHJONG_TEST_REPLAY_FIXTURE__;
      if (!build) throw new Error('replay fixture hatch missing');
      build({ seed: 5, hands: 1 });
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('download-local-replay').first().click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();

    // Parse the exported version-1 envelope and trim to 12 frames so the
    // uncompressed JSON stays cleanly under `MAX_LOCAL_REPLAY_IMPORT_BYTES` (512 KiB).
    const envelope = JSON.parse(readFileSync(downloadPath!, 'utf-8')) as {
      version?: number;
      record?: {
        frames?: unknown[];
        bookmarks?: Array<{ seq?: number }>;
      };
    };
    expect(envelope.version).toBe(1);
    expect(Array.isArray(envelope.record?.frames)).toBe(true);
    expect(envelope.record?.frames?.length ?? 0).toBeGreaterThan(0);
    if (envelope.record?.frames) {
      envelope.record.frames = envelope.record.frames.slice(0, 12);
    }
    if (Array.isArray(envelope.record?.bookmarks)) {
      envelope.record.bookmarks = envelope.record.bookmarks.filter(
        (b) => typeof b.seq === 'number' && b.seq < 12,
      );
    }
    const replayBuffer = Buffer.from(JSON.stringify(envelope), 'utf-8');

    // Wipe localStorage and reload so the library is completely empty before importing.
    await page.evaluate(() => {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
      }
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('download-local-replay')).toHaveCount(0);

    // Open Import modal and import the .json buffer via the file chooser.
    await page.getByRole('button', { name: 'Import replays' }).first().click();
    const fileImportBtn = page.getByTestId('import-local-replay-file');
    await expect(fileImportBtn).toBeVisible();

    const chooserPromise = page.waitForEvent('filechooser');
    await fileImportBtn.click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'mahjong-replay-imported.json',
      mimeType: 'application/json',
      buffer: replayBuffer,
    });

    // Import modal closes and the imported SOLO replay row renders in the library.
    await expect(fileImportBtn).not.toBeVisible();
    await expect(page.getByTestId('download-local-replay')).toHaveCount(1);
    await expect(page.getByText('SOLO', { exact: true }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
