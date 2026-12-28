import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  EXTENDED_YAKU_RULE_NAMES,
  evaluateCustomHand,
  parseHandNotation,
  SCORING_RULES,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { editions, renderGuide } from './guides/GuidePage';
import { type GuideRoute, guideRoutes, guideUrl } from './guides/routes';
import { patternName } from './i18n/patterns';
import { MENU } from './ui/menu/palette';

const origin = 'https://mahjong.robertj.in';
const sitemap = readFileSync(resolve(__dirname, '../public/sitemap.xml'), 'utf8');

describe.each(editions)('Public guides in %s', (locale) => {
  function readGuide(route: GuideRoute): Document {
    return new DOMParser().parseFromString(renderGuide(route, locale), 'text/html');
  }
  it.each([...guideRoutes])('%s links to each topic and a working 3 faan example', (route) => {
    const doc = readGuide(route);
    const canonical = doc.querySelector('link[rel="canonical"]');
    const path = guideUrl(route, locale);
    expect(canonical?.getAttribute('href')).toBe(origin + path);
    expect(doc.documentElement.lang).toBe(locale);
    expect(doc.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(MENU.void0);
    expect(doc.documentElement.style.getPropertyValue('--felt')).toBe(MENU.void0);
    expect(doc.documentElement.style.getPropertyValue('--ivory')).toBe(MENU.text);
    expect(doc.documentElement.style.getPropertyValue('--gold')).toBe(MENU.goldHi);
    expect(doc.querySelector('header nav a[aria-current="page"]')?.getAttribute('href')).toBe(path);
    expect(sitemap).toContain(`<loc>${origin + path}</loc>`);
    for (const edition of editions) {
      const target = guideUrl(route, edition);
      expect(doc.querySelector(`link[hreflang="${edition}"]`)?.getAttribute('href')).toBe(
        origin + target,
      );
      expect(doc.querySelector(`footer a[hreflang="${edition}"]`)?.getAttribute('href')).toBe(
        target,
      );
    }
    for (const topic of guideRoutes) {
      expect(doc.querySelector(`header nav a[href="${guideUrl(topic, locale)}"]`)).not.toBeNull();
    }
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(doc.querySelector('script')).toBeNull();
    for (const anchor of Array.from(doc.querySelectorAll('a[href^="#"]'))) {
      const target = anchor.getAttribute('href')?.slice(1) ?? '';
      expect(doc.getElementById(target), target).not.toBeNull();
    }
    const href = doc.querySelector('figure a')?.getAttribute('href') ?? '';
    const url = new URL(href, origin);
    expect(url.pathname).toBe('/calculator');
    const hand = parseHandNotation(url.searchParams.get('h') ?? '');
    if (!hand.ok) throw new Error('Invalid example notation');
    const result = evaluateCustomHand({
      ...hand,
      selfDraw: url.searchParams.get('selfDraw') === '1',
    });
    expect(result).toMatchObject({ mode: 'win', faan: 3 });
  });

  it('lists every scoring pattern with the engine’s faan and extended-rule flag', () => {
    const doc = readGuide('scoring');
    const rows = Array.from(doc.querySelectorAll('tbody tr'), (row) => ({
      name: row.querySelector('th [lang]')?.textContent,
      faan: Number.parseInt(row.querySelector('.value')?.textContent ?? '', 10),
      extended: row.querySelector('th .optional') !== null,
    }));
    expect(rows).toHaveLength(SCORING_RULES.length);
    for (const { name, faan } of SCORING_RULES) {
      expect(rows).toContainEqual({
        name: locale === 'en' ? name : patternName(name, locale),
        faan,
        extended: EXTENDED_YAKU_RULE_NAMES.has(name),
      });
    }
    expect(doc.querySelectorAll('tbody th .optional')).toHaveLength(4);
    for (const cell of Array.from(doc.querySelectorAll('tbody td:last-child'))) {
      expect(cell.textContent).toMatch(locale === 'en' ? /[A-Za-z]/ : /\p{Script=Han}/u);
    }
  });
});
