import { expect, hermeticTest as test } from './_helpers';
import {
  type CoachedHand,
  expectCoachBarClear,
  expectCoachExplanation,
  turnOnHints,
} from './_helpers-coach';
import { setupThreeTableHooks, startSolo, waitForDealSettled } from './_helpers-three-table';

setupThreeTableHooks();

test('the 3D table can explain the hint without taking a turn', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await turnOnHints(page);
  const errors: string[] = [];
  await startSolo(page, errors);
  await expectCoachExplanation(page, () => waitForDealSettled(page));
  // Both the number and the word "unseen" must fit above the advice.
  await page.setViewportSize({ width: 320, height: 568 });
  await expectCoachExplanation(page, () => waitForDealSettled(page));
  expect(errors).toEqual([]);
});

// Where gang buttons leave the bar no room, it stays away.
for (const [screen, sizes] of [
  [
    'a phone',
    [
      [412, 906],
      [360, 640],
      [915, 412, ['gangs']],
      [667, 375, ['gang', 'gangs']],
    ],
  ],
  [
    'a wide screen',
    [
      [1280, 800],
      [768, 1024, ['gang', 'gangs']],
      [900, 600, ['gang', 'gangs']],
    ],
  ],
] as [string, [number, number, CoachedHand[]?][]][]) {
  test(`the coach covers nothing on ${screen}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: sizes[0]![0], height: sizes[0]![1] });
    await turnOnHints(page);
    const errors: string[] = [];
    await startSolo(page, errors);
    for (const [width, height, away] of sizes) {
      await expectCoachBarClear(page, { width, height }, away, () => waitForDealSettled(page));
    }
    expect(errors, 'console / page errors').toEqual([]);
  });
}
