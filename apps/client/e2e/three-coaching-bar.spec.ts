import { expect, test } from '@playwright/test';
import { type CoachedHand, expectCoachBarClear, turnOnHints } from './_helpers-coach';
import { setupThreeTableHooks, startSolo, waitForDealSettled } from './_helpers-three-table';

setupThreeTableHooks();

for (const [shell, width, height, hands] of [
  ['phone', 412, 906],
  ['small phone', 360, 640],
  // Two gang buttons leave the bar no room here, so it stays away.
  ['sideways phone', 915, 412, ['plan', 'ready', 'gang']],
  ['desktop', 1280, 800],
  ['large desktop', 1440, 900],
] as [string, number, number, CoachedHand[]?][]) {
  test(`the coach covers nothing on a ${shell}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await turnOnHints(page);
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    await expectCoachBarClear(page, hands, () => waitForDealSettled(page));
    expect(errors, 'console / page errors').toEqual([]);
  });
}
