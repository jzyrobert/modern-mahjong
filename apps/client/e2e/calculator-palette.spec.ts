import { expect, test } from './_helpers';

/**
 * A palette tap rewrites the notation field from the parsed hand, so it must
 * not be possible while the typed text is not a hand yet.
 */
test('the tile palette adds to the typed hand and waits while the text is unfinished', async ({
  page,
}) => {
  await page.goto('/calculator');
  const notation = page.getByTestId('calculator-notation-input');
  const nineOfCharacters = page.getByRole('button', { name: 'Add 9 man' });

  await notation.fill('');
  await nineOfCharacters.click();
  await expect(notation).toHaveValue('9m');

  await notation.fill('123m 456p 78');
  await expect(nineOfCharacters).toBeDisabled();
  await nineOfCharacters.click({ force: true });
  await expect(notation).toHaveValue('123m 456p 78');

  await notation.fill('123m 456p 78s');
  await nineOfCharacters.click();
  await expect(notation).toHaveValue('1239m456p78s');
});
