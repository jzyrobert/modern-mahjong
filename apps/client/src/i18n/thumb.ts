import { type Locale, resolveLocale, useI18n } from './index';

const EN = {
  draw: 'Draw',
  discard: 'Discard',
  discardTile: (tile: string) => `Discard ${tile}`,
  chooseFirst: 'Discard: choose a tile first',
  previousTile: 'Choose previous tile',
  nextTile: 'Choose next tile',
  chosen: (tile: string) => `${tile} chosen`,
};

/** The one-thumb controls under a portrait hand. */
export const THUMB_MESSAGES: Record<Locale, typeof EN> = {
  en: EN,
  'zh-HK': {
    draw: '摸牌',
    discard: '打牌',
    discardTile: (tile) => `打出${tile}`,
    chooseFirst: '打牌：請先選牌',
    previousTile: '選上一隻牌',
    nextTile: '選下一隻牌',
    chosen: (tile) => `已選${tile}`,
  },
  'zh-Hans': {
    draw: '摸牌',
    discard: '打牌',
    discardTile: (tile) => `打出${tile}`,
    chooseFirst: '打牌：请先选牌',
    previousTile: '选上一张牌',
    nextTile: '选下一张牌',
    chosen: (tile) => `已选${tile}`,
  },
};

export function useThumbMessages() {
  return THUMB_MESSAGES[resolveLocale(useI18n().locale)];
}
