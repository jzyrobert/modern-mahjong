import { type Honor, type Suit, type Tile, tileLabel } from '@mahjong/game-logic';
import type { Locale } from './index';

const ENGLISH_HONORS: Record<Honor, string> = {
  E: 'East wind',
  S: 'South wind',
  W: 'West wind',
  N: 'North wind',
  Z: 'Red dragon',
  F: 'Green dragon',
  B: 'White dragon',
};

const HONOR_ORDER = 'ESWNZFB';
const RANKS = '一二三四五六七八九';
const CHINESE: Record<Exclude<Locale, 'en'>, { suits: Record<Suit, string>; honors: string }> = {
  'zh-HK': { suits: { man: '萬', pin: '筒', sou: '索' }, honors: '東南西北中發白' },
  'zh-Hans': { suits: { man: '万', pin: '筒', sou: '索' }, honors: '东南西北中发白' },
};

/** A tile's name in full: "6 man", "East wind", 六萬, 東. */
export function tileName(tile: Tile, locale: Locale): string {
  if (locale === 'en') {
    return tile.kind === 'suit' ? `${tile.rank} ${tile.suit}` : ENGLISH_HONORS[tile.honor];
  }
  const { suits, honors } = CHINESE[locale];
  return tile.kind === 'suit'
    ? `${RANKS[tile.rank - 1]}${suits[tile.suit]}`
    : honors[HONOR_ORDER.indexOf(tile.honor)]!;
}

/** The short form used inside sentences: "6m" in English, the full name in Chinese. */
export function tileCode(tile: Tile, locale: Locale): string {
  return locale === 'en' ? tileLabel(tile) : tileName(tile, locale);
}
