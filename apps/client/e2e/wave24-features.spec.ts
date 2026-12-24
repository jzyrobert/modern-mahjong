import { readFileSync } from 'node:fs';
import { type GameState, encodeFrameDeltas } from '@mahjong/game-logic';
import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 24 user-facing features (PR #546):
 *   1. `"Explore in Calculator"` Bridge on `/puzzle`:
 *      opens `/puzzle`, grades a Best-Discard puzzle, clicks
 *      `puzzle-open-calculator`, and verifies navigation to `/calculator?h=...`
 *      with hydrated hand & live evaluation rendered and zero console/page errors.
 *   2. `delta-v1` Compact Replay File Import & Playback:
 *      exports a seeded full 1-hand replay, encodes its frames with
 *      `@mahjong/game-logic`'s `encodeFrameDeltas` into a compact `delta-v1`
 *      envelope (verifying >= 5x JSON size reduction), wipes `localStorage`,
 *      imports the compact `.json` via `import-local-replay-file` (`filechooser`),
 *      opens the imported replay row, and verifies playback timeline & stepping
 *      render cleanly with zero console or page errors.
 */

interface ExportedReplayEnvelope {
  version: 1;
  record: {
    header: {
      handsPlayed: number;
      joinKind: 'online' | 'solo' | 'lan';
    };
    frames: Array<{
      seq: number;
      ts: number;
      state: GameState;
      events: unknown[];
    }>;
    bookmarks: unknown[];
  };
}

test.describe('Wave 24 features: /puzzle Explore in Calculator & delta-v1 compact replay import', () => {
  test('/puzzle "Explore in Calculator" opens /calculator?h=... with live evaluation', async ({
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
    await handTiles.first().click();

    await expect(page.getByTestId('puzzle-result')).toBeVisible();
    const exploreBtn = page.getByTestId('puzzle-open-calculator');
    await expect(exploreBtn).toBeVisible();
    await exploreBtn.click();

    await expect(page).toHaveURL(/\/calculator\?h=/);
    const notationInput = page.getByTestId('calculator-notation-input');
    await expect(notationInput).toBeVisible({ timeout: 15_000 });
    await expect(notationInput).not.toHaveValue('');

    await expect(
      page
        .getByTestId('calculator-result')
        .locator(
          '[data-testid="calculator-mode-discard"], [data-testid="calculator-mode-waiting"], [data-testid="calculator-mode-win"]',
        )
        .first(),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('delta-v1 compact replay JSON imports via file chooser and plays back cleanly', async ({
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

    // Seed a deterministic 1-hand replay and export its canonical full JSON.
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

    const rawJson = readFileSync(downloadPath!, 'utf-8');
    const exported = JSON.parse(rawJson) as ExportedReplayEnvelope;
    expect(exported.version).toBe(1);
    expect(exported.record.frames.length).toBeGreaterThan(10);

    // Encode into compact `delta-v1` cloud replay payload and verify >= 5x compression.
    const stream = encodeFrameDeltas(exported.record.frames.map((f) => f.state));
    const compactPayload = {
      version: 1,
      encoding: 'delta-v1',
      title: 'Compact Delta-V1 E2E',
      summary: {
        handsCount: exported.record.header.handsPlayed,
        maxFaan: 0,
        mode: exported.record.header.joinKind,
      },
      record: {
        header: exported.record.header,
        frames: [],
        bookmarks: exported.record.bookmarks,
      },
      compactFrames: {
        stream,
        meta: exported.record.frames.map(({ seq, ts, events }) => ({ seq, ts, events })),
      },
    };
    const compactJson = JSON.stringify(compactPayload);
    expect(compactJson.length).toBeLessThan(rawJson.length / 5);

    // Wipe localStorage and reload so the library is empty before importing.
    await page.evaluate(() => {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
      }
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('download-local-replay')).toHaveCount(0);

    // Import the `delta-v1` compact JSON via the file chooser.
    await page.getByRole('button', { name: 'Import replays' }).first().click();
    const fileImportBtn = page.getByTestId('import-local-replay-file');
    await expect(fileImportBtn).toBeVisible();

    const chooserPromise = page.waitForEvent('filechooser');
    await fileImportBtn.click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'mahjong-replay-delta-v1.json',
      mimeType: 'application/json',
      buffer: Buffer.from(compactJson, 'utf-8'),
    });

    await expect(fileImportBtn).not.toBeVisible();
    await expect(page.getByTestId('download-local-replay')).toHaveCount(1);

    // Open the imported replay and verify playback timeline & stepping render cleanly.
    await page.getByText('SOLO', { exact: true }).first().click();
    await expect(page.getByLabel('Replay timeline')).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('Step forward').click();
    await page.getByLabel('Step forward').click();

    expect(errors).toEqual([]);
  });
});
