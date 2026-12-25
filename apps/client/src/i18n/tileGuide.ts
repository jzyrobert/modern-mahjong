import type { Honor, SuitRank } from '@mahjong/game-logic';
import {
  FAMILIES,
  type Face,
  faceHint as englishHint,
  faceName as englishName,
  faceTile,
} from '../ui/learn/faces';
import type { Locale } from './index';
import { tileName } from './tiles';

const EN = {
  spot: 'How to spot it',
  copies: '4 copies in the 136-tile set',
  close: 'Close',
  previous: 'Prev',
  next: 'Next',
  previousTile: 'Previous tile',
  nextTile: 'Next tile',
  dismiss: 'Dismiss tile detail',
  hideControls: 'Hide controls',
  showControls: 'Show controls',
  printCard: 'Print card',
  cardTitle: 'Mahjong Tile Reference',
  name: englishName,
  hint: englishHint,
  familyHint: (id: string) => FAMILIES.find((family) => family.id === id)?.hint ?? '',
  familyCount: (id: string, kinds: number) => {
    const noun = id === 'winds' || id === 'dragons' ? id : 'unique';
    return `${kinds * 4} tiles · ${kinds} ${noun} × 4`;
  },
};

interface ChineseFaces {
  man: (tile: string) => string;
  pin: Record<SuitRank, string>;
  sou: Record<SuitRank, string>;
  honors: Record<Honor, { name: string; hint: string }>;
  families: Record<string, string>;
}

function chinese(
  locale: Exclude<Locale, 'en'>,
  words: Omit<typeof EN, 'name' | 'hint' | 'familyHint'>,
  faces: ChineseFaces,
): typeof EN {
  return {
    ...words,
    name: (face: Face) => {
      const tile = faceTile(face);
      return tile.kind === 'honor' ? faces.honors[tile.honor].name : tileName(tile, locale);
    },
    hint: (face: Face) => {
      const tile = faceTile(face);
      if (tile.kind === 'honor') return faces.honors[tile.honor].hint;
      return tile.suit === 'man' ? faces.man(tileName(tile, locale)) : faces[tile.suit][tile.rank];
    },
    familyHint: (id) => faces.families[id] ?? '',
  };
}

/** The tile guide: names, how to recognise each tile, and the buttons around them. */
export const TILE_GUIDE: Record<Locale, typeof EN> = {
  en: EN,
  'zh-HK': chinese(
    'zh-HK',
    {
      spot: '怎樣辨認',
      copies: '一副 136 隻牌裏有 4 隻',
      close: '關閉',
      previous: '上一隻',
      next: '下一隻',
      previousTile: '上一隻牌',
      nextTile: '下一隻牌',
      dismiss: '關閉牌面說明',
      hideControls: '隱藏按鈕',
      showControls: '顯示按鈕',
      printCard: '列印',
      cardTitle: '麻雀牌一覽',
      familyCount: (_id, kinds) => `${kinds * 4} 隻 · ${kinds} 款 × 4`,
    },
    {
      man: (tile) => `上面寫「${tile[0]}」，下面寫「萬」。`,
      pin: {
        1: '中間一個大圓，花紋最多。',
        2: '兩個圓，一上一下。',
        3: '三個圓，斜斜排成一線。',
        4: '四個圓，排成正方形。',
        5: '四角各一個圓，中間再一個，像骰子的五點。',
        6: '六個圓，分兩直行，每行三個。',
        7: '上面三個圓斜排，下面四個排成正方形。',
        8: '八個圓，分兩直行，每行四個。',
        9: '九個圓，三行三列。',
      },
      sou: {
        1: '畫的是一隻雀鳥，不是竹枝。',
        2: '兩枝竹，一上一下。',
        3: '三枝竹，上一枝，下兩枝。',
        4: '四枝竹，排成正方形。',
        5: '四角各一枝竹，中間再一枝。',
        6: '六枝竹，分兩排，每排三枝。',
        7: '最上一枝竹，下面兩排，每排三枝。',
        8: '八枝竹，分上下兩排，中間的竹枝斜放，像 M 和 W。',
        9: '九枝竹，分三排，每排三枝。',
      },
      honors: {
        E: { name: '東風', hint: '寫着「東」字，沒有數字。' },
        S: { name: '南風', hint: '寫着「南」字，沒有數字。' },
        W: { name: '西風', hint: '寫着「西」字，沒有數字。' },
        N: { name: '北風', hint: '寫着「北」字，沒有數字。' },
        Z: { name: '紅中', hint: '寫着「中」字，通常是紅色。' },
        F: { name: '發財', hint: '寫着「發」字，通常是綠色。' },
        B: {
          name: '白板',
          hint: '只有一個方框，或者完全空白。空白的備用牌不算在內，開局前先問清楚。',
        },
      },
      families: {
        man: '上面是一至九，下面是「萬」字，每款四隻。',
        pin: '數一數圓圈，二至九筒；一筒是一個大圓。每款四隻。',
        sou: '數一數竹枝，二至九索；一索畫的是雀鳥。每款四隻。',
        winds: '東、南、西、北，沒有數字，每款四隻。',
        dragons: '中、發、白，白板是方框或者空白，每款四隻。',
      },
    },
  ),
  'zh-Hans': chinese(
    'zh-Hans',
    {
      spot: '怎样辨认',
      copies: '一副 136 张牌里有 4 张',
      close: '关闭',
      previous: '上一张',
      next: '下一张',
      previousTile: '上一张牌',
      nextTile: '下一张牌',
      dismiss: '关闭牌面说明',
      hideControls: '隐藏按钮',
      showControls: '显示按钮',
      printCard: '打印',
      cardTitle: '麻将牌一览',
      familyCount: (_id, kinds) => `${kinds * 4} 张 · ${kinds} 种 × 4`,
    },
    {
      man: (tile) => `上面写“${tile[0]}”，下面写“万”（牌面多用繁体“萬”）。`,
      pin: {
        1: '中间一个大圆，花纹最多。',
        2: '两个圆，一上一下。',
        3: '三个圆，斜着排成一线。',
        4: '四个圆，排成正方形。',
        5: '四角各一个圆，中间再一个，像骰子的五点。',
        6: '六个圆，分两列，每列三个。',
        7: '上面三个圆斜排，下面四个排成正方形。',
        8: '八个圆，分两列，每列四个。',
        9: '九个圆，三行三列。',
      },
      sou: {
        1: '画的是一只鸟，不是竹子。',
        2: '两根竹子，一上一下。',
        3: '三根竹子，上一根，下两根。',
        4: '四根竹子，排成正方形。',
        5: '四角各一根竹子，中间再一根。',
        6: '六根竹子，分两排，每排三根。',
        7: '最上一根竹子，下面两排，每排三根。',
        8: '八根竹子，分上下两排，中间的竹子斜放，像 M 和 W。',
        9: '九根竹子，分三排，每排三根。',
      },
      honors: {
        E: { name: '东风', hint: '写着“东”（繁体“東”），没有数字。' },
        S: { name: '南风', hint: '写着“南”，没有数字。' },
        W: { name: '西风', hint: '写着“西”，没有数字。' },
        N: { name: '北风', hint: '写着“北”，没有数字。' },
        Z: { name: '红中', hint: '写着“中”，通常是红色。' },
        F: { name: '发财', hint: '写着“发”（繁体“發”），通常是绿色。' },
        B: {
          name: '白板',
          hint: '只有一个方框，或者完全空白。空白的备用牌不算在内，开局前先问清楚。',
        },
      },
      families: {
        man: '上面是一至九，下面是“万”字，每种四张。',
        pin: '数一数圆圈，二至九筒；一筒是一个大圆。每种四张。',
        sou: '数一数竹子，二至九索；一索画的是鸟。每种四张。',
        winds: '东、南、西、北，没有数字，每种四张。',
        dragons: '中、发、白，白板是方框或者空白，每种四张。',
      },
    },
  ),
};
