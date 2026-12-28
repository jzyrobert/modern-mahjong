import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { MENU } from './palette';

test('the installed web app opens on the same ground as the lobby and both table views', () => {
  const manifest = JSON.parse(
    readFileSync(join(__dirname, '../../../public/manifest.webmanifest'), 'utf8'),
  );
  const { expo } = JSON.parse(readFileSync(join(__dirname, '../../../app.json'), 'utf8'));
  expect(expo.platforms).toEqual(['web']);
  expect(expo.userInterfaceStyle).toBe('dark');
  expect(expo.splash.backgroundColor).toBe(MENU.void0);
  expect(manifest.background_color).toBe(MENU.void0);
  expect(manifest.theme_color).toBe(MENU.void0);
});
