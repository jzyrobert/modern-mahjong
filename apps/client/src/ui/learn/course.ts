import type { LessonText } from '../../i18n/tutorial';
import type { Face } from './faces';

/** The English names its claims itself, so only the Chinese follows the claim-term setting. */
export type CourseText = LessonText & { en: string };

export interface CourseStep {
  id: string;
  chapter: CourseText;
  title: CourseText;
  body: CourseText;
  groups: readonly (readonly Face[])[];
  caption?: CourseText;
  question: CourseText;
  choices: readonly { label: CourseText; tiles?: readonly Face[]; feedback: CourseText }[];
  correct: number;
}

const TABLE_AND_TILES: CourseText = {
  en: 'Table and tiles',
  'zh-HK': '認識麻雀牌',
  'zh-Hans': '认识麻将牌',
};
const PAIRS_AND_SETS: CourseText = {
  en: 'Pairs and sets',
  'zh-HK': '怎樣湊牌',
  'zh-Hans': '怎么凑牌',
};
const HOW_A_HAND_PLAYS: CourseText = {
  en: 'How a hand plays',
  'zh-HK': '一局怎樣進行',
  'zh-Hans': '一局怎么进行',
};
const CLAIMING_DISCARDS: CourseText = {
  en: 'Claiming discards',
  'zh-HK': '拿別人打出的牌',
  'zh-Hans': '拿别人打出的牌',
};
const SMART_TILE_CHOICES: CourseText = {
  en: 'Smart tile choices',
  'zh-HK': '打哪隻牌好',
  'zh-Hans': '打哪张牌好',
};
const MINI_HAND_PRACTICE: CourseText = {
  en: 'Mini-hand practice',
  'zh-HK': '動手練習',
  'zh-Hans': '动手练习',
};

export const STEPS: readonly CourseStep[] = [
  // Chapter 1: Table and tiles
  {
    id: 'table-goal',
    chapter: TABLE_AND_TILES,
    title: {
      en: 'Four players, 14 tiles',
      'zh-HK': '四個人，14 隻牌',
      'zh-Hans': '四个人，14 张牌',
    },
    body: {
      en: 'Four people play. Your tiles are your hand. A standard win needs four groups of three and one pair.',
      'zh-HK':
        '麻雀由四個人一起打。你手上的牌叫「手牌」。一般要湊齊四組牌（每組三隻），再加一對一樣的牌，才算贏。贏了叫「食糊」，那一對叫「眼」。',
      'zh-Hans':
        '麻将由四个人一起打。你手里的牌叫“手牌”。一般要凑齐四组牌（每组三张），再加一对一样的牌，才算赢。赢了叫“和牌”（也写作“胡牌”），那一对叫“将”。',
    },
    groups: [
      ['m2', 'm3', 'm4'],
      ['p5', 'p6', 'p7'],
      ['s3', 's3', 's3'],
      ['E', 'E', 'E'],
      ['Z', 'Z'],
    ],
    question: {
      en: 'Which hand are you building?',
      'zh-HK': '你要湊成怎樣的一副牌？',
      'zh-Hans': '你要凑成怎样的一副牌？',
    },
    choices: [
      {
        label: { en: 'Fourteen pairs', 'zh-HK': '十四對', 'zh-Hans': '十四对' },
        feedback: {
          en: 'Not quite. A standard winning hand uses four 3-tile groups and one pair, not 14 pairs.',
          'zh-HK': '一般食糊要四組牌加一對眼，對子只要一對，不是十四對。',
          'zh-Hans': '一般和牌要四组牌加一对将，对子只要一对，不是十四对。',
        },
      },
      {
        label: {
          en: 'Four groups of three and a pair',
          'zh-HK': '四組三隻的牌，加一對眼',
          'zh-Hans': '四组三张的牌，加一对将',
        },
        feedback: {
          en: 'Four 3-tile groups plus one pair equals 14 tiles. Keep your hand hidden and sorted by suit then number.',
          'zh-HK': '四組三隻，加上一對眼，剛好 14 隻。手牌不要讓別人看到，同類的排在一起會更清楚。',
          'zh-Hans':
            '四组三张，加上一对将，刚好 14 张。手牌不要让别人看到，同类的排在一起会更清楚。',
        },
      },
      {
        label: { en: 'An empty hand', 'zh-HK': '手上一隻牌都沒有', 'zh-Hans': '手里一张牌都没有' },
        feedback: {
          en: 'Mahjong is about completing a 14-tile hand, not getting rid of all your tiles.',
          'zh-HK': '麻雀是要湊齊 14 隻牌，不是比誰先把牌打光。',
          'zh-Hans': '麻将是要凑齐 14 张牌，不是比谁先把牌打光。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'three-suits',
    chapter: TABLE_AND_TILES,
    title: { en: 'Spotting the three suits', 'zh-HK': '三種花色', 'zh-Hans': '三种花色' },
    body: {
      en: 'Numbered tiles come in three suits from 1 to 9, called Dots, Bamboo, and Characters. Dots show circles, except 1 Dot shows one large ornate wheel. Bamboo shows sticks, except 1 Bamboo pictures a perched bird.',
      'zh-HK':
        '有數字的牌分三種花色，每種由一至九：筒子、索子和萬子。筒子畫圓圈，有幾個圈就是幾筒，只有一筒是一個花紋很多的大圓。索子畫竹枝，有幾枝就是幾索，只有一索畫的是雀鳥。萬子寫着數字，下一步再看。',
      'zh-Hans':
        '有数字的牌分三种花色，每种从一到九：筒子、索子（也叫条子）和万子。筒子画圆圈，有几个圈就是几筒，只有一筒是一个花纹很多的大圆。索子画竹子，有几根就是几索，只有一索画的是鸟。万子写着数字，下一步再看。',
    },
    groups: [
      ['p1', 'p2', 'p3'],
      ['s1', 's2', 's3'],
      ['m1', 'm2', 'm3'],
    ],
    caption: {
      en: 'Dots, Bamboo, and Characters from 1 to 3',
      'zh-HK': '一至三的筒子、索子和萬子',
      'zh-Hans': '一到三的筒子、索子和万子',
    },
    question: {
      en: 'Which tile is the 1 of Bamboo?',
      'zh-HK': '哪一隻是一索？',
      'zh-Hans': '哪一张是一索？',
    },
    choices: [
      {
        label: { en: 'Large ornate wheel', 'zh-HK': '一個大圓', 'zh-Hans': '一个大圆' },
        tiles: ['p1'],
        feedback: {
          en: 'That ornate wheel is 1 Dot. Look for the bird to spot 1 Bamboo.',
          'zh-HK': '大圓是一筒。想找一索，就找畫了雀鳥的那隻。',
          'zh-Hans': '大圆是一筒。想找一索，就找画了鸟的那张。',
        },
      },
      {
        label: { en: 'Two sticks', 'zh-HK': '兩枝竹', 'zh-Hans': '两根竹子' },
        tiles: ['s2'],
        feedback: {
          en: 'Two sticks is 2 Bamboo. The 1 Bamboo breaks the pattern with a bird illustration.',
          'zh-HK': '兩枝竹是二索。一索不畫竹枝，畫的是雀鳥。',
          'zh-Hans': '两根竹子是二索。一索不画竹子，画的是鸟。',
        },
      },
      {
        label: { en: 'Perched bird', 'zh-HK': '一隻雀鳥', 'zh-Hans': '一只鸟' },
        tiles: ['s1'],
        feedback: {
          en: 'Right. 1 Bamboo shows a bird instead of a single stick.',
          'zh-HK': '一索畫的是雀鳥，不是一枝竹。',
          'zh-Hans': '一索画的是鸟，不是一根竹子。',
        },
      },
    ],
    correct: 2,
  },
  {
    id: 'characters-suit',
    chapter: TABLE_AND_TILES,
    title: {
      en: 'Reading 1–9 Characters',
      'zh-HK': '萬子：看上面的數字',
      'zh-Hans': '万子：看上面的数字',
    },
    body: {
      en: 'You do not need to read Chinese to play Characters. Each Character tile has two stacked marks. The lower symbol (萬) is the same on all nine, while the upper numeral counts from 1 to 9. Compare the upper mark to tell them apart.',
      'zh-HK':
        '萬子上下各有一個字。下面的「萬」字，九款牌都一樣；上面的數字由一至九，告訴你這是幾萬。例如上面寫着「三」，就是三萬。',
      'zh-Hans':
        '万子上下各有一个字。下面的字是繁体“萬”，九种牌都一样；上面的数字从一到九，告诉你这是几万。例如上面写着“三”，就是三万。',
    },
    groups: [['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']],
    caption: {
      en: 'Upper mark shows 1–9, lower mark shows the Character suit',
      'zh-HK': '上面由一至九，下面都是「萬」字',
      'zh-Hans': '上面从一到九，下面的字都一样',
    },
    question: {
      en: 'How do you tell 2 Characters apart from 5 Characters?',
      'zh-HK': '怎樣分辨二萬和五萬？',
      'zh-Hans': '怎么分辨二万和五万？',
    },
    choices: [
      {
        label: {
          en: 'Compare the upper numeral above the shared mark',
          'zh-HK': '看上面的數字',
          'zh-Hans': '看上面的数字',
        },
        feedback: {
          en: 'Exactly. The lower symbol stays the same, so the upper numeral tells you the number 1 through 9.',
          'zh-HK': '下面的「萬」字都一樣，看上面的數字就知道是幾萬。',
          'zh-Hans': '下面的字都一样，看上面的数字就知道是几万。',
        },
      },
      {
        label: {
          en: 'Count the dots around the border',
          'zh-HK': '數一數牌邊有多少個圓圈',
          'zh-Hans': '数一数牌边有多少个圆圈',
        },
        feedback: {
          en: 'Characters have no border dots. Those belong to the Dots suit, so read the upper numeral instead.',
          'zh-HK': '萬子沒有圓圈，畫圓圈的是筒子。看上面的數字就可以了。',
          'zh-Hans': '万子没有圆圈，画圆圈的是筒子。看上面的数字就行了。',
        },
      },
      {
        label: {
          en: 'Check the lower symbol, which changes each rank',
          'zh-HK': '看下面的字，每款都不同',
          'zh-Hans': '看下面的字，每种都不同',
        },
        feedback: {
          en: 'The lower symbol is identical on all Character tiles. Only the upper numeral changes.',
          'zh-HK': '九款萬子下面都是同一個「萬」字，不同的只是上面的數字。',
          'zh-Hans': '九种万子下面都是同一个字，不同的只是上面的数字。',
        },
      },
    ],
    correct: 0,
  },
  {
    id: 'spot-seven-characters',
    chapter: TABLE_AND_TILES,
    title: {
      en: 'Spot 7 Characters by shape',
      'zh-HK': '別看錯七萬和九萬',
      'zh-Hans': '别看错七万和九万',
    },
    body: {
      en: 'To spot 7 Characters quickly, look above the shared suit mark for a crossing bar with a long bent stroke sweeping to the right. Compare the three Character tiles below and pick the 7.',
      'zh-HK':
        '打得快的時候，「七」和「九」最容易看錯，因為兩個字最後一筆都向右彎。分別在左邊：「九」有長長的一撇伸到左下角，「七」沒有，只有一橫穿過去。',
      'zh-Hans':
        '打得快的时候，“七”和“九”最容易看错，因为两个字最后一笔都向右弯。区别在左边：“九”有长长的一撇伸到左下角，“七”没有，只有一横穿过去。',
    },
    groups: [['m3', 'm7', 'm9']],
    caption: { en: 'Three Character tiles', 'zh-HK': '三隻萬子', 'zh-Hans': '三张万子' },
    question: {
      en: 'Which tile is 7 Characters?',
      'zh-HK': '按數字順序，六萬和八萬中間是哪一隻？',
      'zh-Hans': '按数字顺序，六万和八万中间是哪一张？',
    },
    choices: [
      {
        label: { en: 'Option A', 'zh-HK': '選項甲', 'zh-Hans': '选项甲' },
        tiles: ['m3'],
        feedback: {
          en: 'Option A shows three horizontal bars, which is 3 Characters.',
          'zh-HK': '這隻上面有三橫，是三萬。',
          'zh-Hans': '这张上面有三横，是三万。',
        },
      },
      {
        label: { en: 'Option B', 'zh-HK': '選項乙', 'zh-Hans': '选项乙' },
        tiles: ['m7'],
        feedback: {
          en: 'Option B has the crossing bar with a long bent stroke for 7 Characters.',
          'zh-HK': '六、七、八，中間就是七萬。它有一橫穿過去，左邊沒有長撇。',
          'zh-Hans': '六、七、八，中间就是七万。它有一横穿过去，左边没有长撇。',
        },
      },
      {
        label: { en: 'Option C', 'zh-HK': '選項丙', 'zh-Hans': '选项丙' },
        tiles: ['m9'],
        feedback: {
          en: 'Option C is 9 Characters, with a hook curving down and out.',
          'zh-HK': '這隻是九萬，排在八萬後面。看看左邊長長的一撇，「七」是沒有的。',
          'zh-Hans': '这张是九万，排在八万后面。看看左边长长的一撇，“七”是没有的。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'honors-copies',
    chapter: TABLE_AND_TILES,
    title: {
      en: 'Winds, Dragons, and four copies',
      'zh-HK': '番子，每款四隻',
      'zh-Hans': '字牌，每种四张',
    },
    body: {
      en: 'Seven honor tiles have no numbers. There are four Winds (East, South, West, North) and three Dragons (Red, Green, and White, a blank or framed tile). Direction names on Winds do not depend on how you turn a tile. Every face has four copies.',
      'zh-HK':
        '另外七款牌沒有數字，叫「番子」（又叫字牌）。東、南、西、北是四款「風牌」；紅中、發財、白板是三款「三元牌」，白板是空白的，或者只有一個方框。風牌怎樣轉，名稱都不變。所有牌都一樣，每款有四隻。',
      'zh-Hans':
        '另外七种牌没有数字，叫“字牌”。东、南、西、北是四种“风牌”；红中、发财、白板是三种“三元牌”（又叫箭牌），白板是空白的，或者只有一个方框。风牌怎么转，名称都不变。所有牌都一样，每种有四张。',
    },
    groups: [
      ['E', 'S', 'W', 'N'],
      ['Z', 'F', 'B'],
    ],
    caption: {
      en: 'Four Winds and three Dragons (Red, Green, White)',
      'zh-HK': '四款風牌，三款三元牌（中、發、白）',
      'zh-Hans': '四种风牌，三种三元牌（中、发、白）',
    },
    question: {
      en: 'If three Red Dragons are already face-up on the table, how many remain unseen?',
      'zh-HK': '枱面上已經翻開了三隻紅中，還有幾隻未出現？',
      'zh-Hans': '桌面上已经翻开了三张红中，还有几张没出现？',
    },
    choices: [
      {
        label: { en: 'Zero', 'zh-HK': '一隻都沒有', 'zh-Hans': '一张都没有' },
        feedback: {
          en: 'Each tile face has four copies, not three, so one Red Dragon is still out there.',
          'zh-HK': '每款牌有四隻，不是三隻，所以還有一隻紅中未出現。',
          'zh-Hans': '每种牌有四张，不是三张，所以还有一张红中没出现。',
        },
      },
      {
        label: { en: 'One', 'zh-HK': '一隻', 'zh-Hans': '一张' },
        feedback: {
          en: 'With four copies of every tile face, three visible leaves one unseen.',
          'zh-HK': '每款牌都有四隻，看到了三隻，就剩下一隻。',
          'zh-Hans': '每种牌都有四张，看到了三张，就剩下一张。',
        },
      },
      {
        label: { en: 'Two', 'zh-HK': '兩隻', 'zh-Hans': '两张' },
        feedback: {
          en: 'There are four copies of each tile in total, so three visible leaves just one.',
          'zh-HK': '每款牌一共四隻，看到了三隻，只會剩下一隻。',
          'zh-Hans': '每种牌一共四张，看到了三张，只会剩下一张。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'spot-west-wind',
    chapter: TABLE_AND_TILES,
    title: {
      en: 'Spot West Wind by shape',
      'zh-HK': '認清風牌和次序',
      'zh-Hans': '认清风牌和次序',
    },
    body: {
      en: 'West Wind, South Wind, and Red Dragon look similar at first glance. To spot West Wind, look for a boxy shape tucked under a flat roof bar at the top of the character. Pick West Wind below.',
      'zh-HK':
        '「南」、「西」、「中」三個字都有方框，牌小就容易看錯，要看清楚筆畫。四款風牌還有固定次序：東、南、西、北，之後又回到東，輪流打牌也跟這個次序。紅中不是風牌，不在次序裏。',
      'zh-Hans':
        '“南”“西”“中”三个字都有方框，牌小就容易看错，要看清楚笔画。四种风牌还有固定次序：东、南、西、北，然后又回到东，轮流打牌也按这个次序。红中不是风牌，不在次序里。',
    },
    groups: [['S', 'W', 'Z']],
    caption: {
      en: 'South Wind, West Wind, and Red Dragon',
      'zh-HK': '南風、西風和紅中',
      'zh-Hans': '南风、西风和红中',
    },
    question: {
      en: 'Which tile is West Wind?',
      'zh-HK': '按風牌的次序，南風之後是哪一隻？',
      'zh-Hans': '按风牌的次序，南风之后是哪一张？',
    },
    choices: [
      {
        label: { en: 'Option A', 'zh-HK': '選項甲', 'zh-Hans': '选项甲' },
        tiles: ['S'],
        feedback: {
          en: 'Option A is South Wind, which has a tall enclosing frame around inner strokes.',
          'zh-HK': '這隻就是南風，框裏還有幾筆。南之後是西。',
          'zh-Hans': '这张就是南风，框里还有几笔。南之后是西。',
        },
      },
      {
        label: { en: 'Option B', 'zh-HK': '選項乙', 'zh-Hans': '选项乙' },
        tiles: ['Z'],
        feedback: {
          en: 'Option B is Red Dragon, a narrow vertical line piercing a single box.',
          'zh-HK': '這隻是紅中，一豎穿過方框。它是三元牌，不是風牌。',
          'zh-Hans': '这张是红中，一竖穿过方框。它是三元牌，不是风牌。',
        },
      },
      {
        label: { en: 'Option C', 'zh-HK': '選項丙', 'zh-Hans': '选项丙' },
        tiles: ['W'],
        feedback: {
          en: 'Option C shows the boxy shape under a flat roof bar for West Wind.',
          'zh-HK': '東、南、西、北，南之後就是西風：上面一橫，下面一個方框。',
          'zh-Hans': '东、南、西、北，南之后就是西风：上面一横，下面一个方框。',
        },
      },
    ],
    correct: 2,
  },

  // Chapter 2: Pairs and sets
  {
    id: 'building-pair',
    chapter: PAIRS_AND_SETS,
    title: {
      en: 'Building a pair',
      'zh-HK': '對子：兩隻一樣的牌',
      'zh-Hans': '对子：两张一样的牌',
    },
    body: {
      en: 'A pair is two identical tiles of the same suit and number, or two identical honors. Standard winning hands need one pair. Two different suits with the same number do not make a pair.',
      'zh-HK':
        '兩隻一模一樣的牌叫「對子」：數字牌要花色和數字都相同，番子要同一款。一般食糊要有一個對子做眼。只是數字一樣、花色不同，不算對子。',
      'zh-Hans':
        '两张一模一样的牌叫“对子”：数字牌要花色和数字都相同，字牌要同一种。一般和牌要有一个对子做将。只是数字一样、花色不同，不算对子。',
    },
    groups: [
      ['p4', 'p4'],
      ['W', 'W'],
    ],
    caption: { en: 'Two valid pairs', 'zh-HK': '兩個對子', 'zh-Hans': '两个对子' },
    question: {
      en: 'Which two tiles form a legal pair?',
      'zh-HK': '哪兩隻牌是對子？',
      'zh-Hans': '哪两张牌是对子？',
    },
    choices: [
      {
        label: { en: '6 Dots and 6 Bamboo', 'zh-HK': '六筒和六索', 'zh-Hans': '六筒和六索' },
        tiles: ['p6', 's6'],
        feedback: {
          en: 'Different suits do not pair up, even when their numbers match.',
          'zh-HK': '數字都是六，但花色不同，不算對子。',
          'zh-Hans': '数字都是六，但花色不同，不算对子。',
        },
      },
      {
        label: { en: 'South Wind and North Wind', 'zh-HK': '南風和北風', 'zh-Hans': '南风和北风' },
        tiles: ['S', 'N'],
        feedback: {
          en: 'Both are Winds, but a pair requires two identical tiles.',
          'zh-HK': '兩隻都是風牌，但不是同一款，不算對子。',
          'zh-Hans': '两张都是风牌，但不是同一种，不算对子。',
        },
      },
      {
        label: {
          en: 'White Dragon and White Dragon',
          'zh-HK': '白板和白板',
          'zh-Hans': '白板和白板',
        },
        tiles: ['B', 'B'],
        feedback: {
          en: 'Yes. Two identical White Dragons form a valid pair.',
          'zh-HK': '兩隻一模一樣的白板，就是對子。',
          'zh-Hans': '两张一模一样的白板，就是对子。',
        },
      },
    ],
    correct: 2,
  },
  {
    id: 'sequences',
    chapter: PAIRS_AND_SETS,
    title: {
      en: 'Sequences (runs of three)',
      'zh-HK': '順子：三隻連續的牌',
      'zh-Hans': '顺子：三张连续的牌',
    },
    body: {
      en: 'A sequence is three consecutive numbers in the same suit, like 4-5-6 of Bamboo. You cannot mix suits, and numbers do not wrap around from 9 back to 1.',
      'zh-HK':
        '同一種花色、數字連續的三隻牌叫「順子」，例如四、五、六索。不同花色不可以混在一起，數字也不可以由九接回一。',
      'zh-Hans':
        '同一种花色、数字连续的三张牌叫“顺子”，例如四、五、六索。不同花色不能混在一起，数字也不能从九接回一。',
    },
    groups: [
      ['s4', 's5', 's6'],
      ['m7', 'm8', 'm9'],
    ],
    caption: { en: 'Two valid sequences', 'zh-HK': '兩組順子', 'zh-Hans': '两组顺子' },
    question: {
      en: 'Which group is a legal sequence?',
      'zh-HK': '哪一組是順子？',
      'zh-Hans': '哪一组是顺子？',
    },
    choices: [
      {
        label: { en: '8-9-1 Dots', 'zh-HK': '八、九、一筒', 'zh-Hans': '八、九、一筒' },
        tiles: ['p8', 'p9', 'p1'],
        feedback: {
          en: 'Sequences cannot wrap around from 9 to 1. The highest run is 7-8-9.',
          'zh-HK': '九之後不可以接回一，最大的順子是七、八、九。',
          'zh-Hans': '九之后不能接回一，最大的顺子是七、八、九。',
        },
      },
      {
        label: { en: '3-4-5 Characters', 'zh-HK': '三、四、五萬', 'zh-Hans': '三、四、五万' },
        tiles: ['m3', 'm4', 'm5'],
        feedback: {
          en: 'Three consecutive numbers in the same suit make a valid sequence.',
          'zh-HK': '同一種花色，三個數字連續，就是順子。',
          'zh-Hans': '同一种花色，三个数字连续，就是顺子。',
        },
      },
      {
        label: {
          en: '2 Dots, 3 Bamboo, 4 Characters',
          'zh-HK': '二筒、三索、四萬',
          'zh-Hans': '二筒、三索、四万',
        },
        tiles: ['p2', 's3', 'm4'],
        feedback: {
          en: 'All three tiles in a sequence must belong to the same suit.',
          'zh-HK': '數字連續還不夠，順子的三隻牌要同一種花色。',
          'zh-Hans': '数字连续还不够，顺子的三张牌要同一种花色。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'triplets',
    chapter: PAIRS_AND_SETS,
    title: {
      en: 'Triplets (including honors)',
      'zh-HK': '刻子：三隻一樣的牌',
      'zh-Hans': '刻子：三张一样的牌',
    },
    body: {
      en: 'A triplet is three identical tiles, either the same suit and number or three matching honors. Winds and Dragons cannot form sequences because they have no numbers, so you usually use them in triplets or pairs.',
      'zh-HK':
        '三隻一模一樣的牌叫「刻子」，數字牌和番子都可以。風牌和三元牌沒有數字，湊不成順子，所以多數用來湊刻子，或者做眼。',
      'zh-Hans':
        '三张一模一样的牌叫“刻子”，数字牌和字牌都可以。风牌和三元牌没有数字，凑不成顺子，所以多半用来凑刻子，或者做将。',
    },
    groups: [
      ['m6', 'm6', 'm6'],
      ['F', 'F', 'F'],
    ],
    caption: {
      en: 'A numbered triplet and an honor triplet',
      'zh-HK': '一組萬子刻子，一組番子刻子',
      'zh-Hans': '一组万子刻子，一组字牌刻子',
    },
    question: {
      en: 'Which honor group is legal in a standard winning hand?',
      'zh-HK': '哪三隻番子可以算一組牌？',
      'zh-Hans': '哪三张字牌可以算一组牌？',
    },
    choices: [
      {
        label: {
          en: 'East, South, West',
          'zh-HK': '東風、南風、西風',
          'zh-Hans': '东风、南风、西风',
        },
        tiles: ['E', 'S', 'W'],
        feedback: {
          en: 'Three different Winds do not form a sequence. A standard honor group needs three matching tiles.',
          'zh-HK': '三款不同的風牌不是順子。番子要三隻一樣，才算一組。',
          'zh-Hans': '三种不同的风牌不是顺子。字牌要三张一样，才算一组。',
        },
      },
      {
        label: {
          en: 'Red, Green, White',
          'zh-HK': '紅中、發財、白板',
          'zh-Hans': '红中、发财、白板',
        },
        tiles: ['Z', 'F', 'B'],
        feedback: {
          en: 'Different Dragons cannot form a sequence. You need three of the same Dragon.',
          'zh-HK': '三款不同的三元牌也不是順子，要三隻同一款才行。',
          'zh-Hans': '三种不同的三元牌也不是顺子，要三张同一种才行。',
        },
      },
      {
        label: { en: 'Three East Winds', 'zh-HK': '三隻東風', 'zh-Hans': '三张东风' },
        tiles: ['E', 'E', 'E'],
        feedback: {
          en: 'Right. Three identical East Winds form a legal triplet.',
          'zh-HK': '三隻一模一樣的東風，就是一組刻子。',
          'zh-Hans': '三张一模一样的东风，就是一组刻子。',
        },
      },
    ],
    correct: 2,
  },
  {
    id: 'complete-hand-missing',
    chapter: PAIRS_AND_SETS,
    title: { en: 'Spot the missing tile', 'zh-HK': '還差哪一隻？', 'zh-Hans': '还差哪一张？' },
    body: {
      en: 'Rare special hands exist, though a standard winning hand has four 3-tile groups and one pair. When 13 tiles leave you needing just one more, you are waiting to win. In these 13 tiles, three groups and a pair are finished.',
      'zh-HK':
        '除了少數特別牌型，食糊都是四組牌加一對眼。手上有 13 隻牌，只差一隻就食糊，叫做「叫糊」。下面這 13 隻牌，已經有三組牌和一對眼。',
      'zh-Hans':
        '除了少数特殊牌型，和牌都是四组牌加一对将。手里有 13 张牌，只差一张就和牌，叫作“听牌”。下面这 13 张牌，已经有三组牌和一对将。',
    },
    groups: [
      ['m2', 'm3', 'm4'],
      ['p6', 'p7', 'p8'],
      ['s8', 's8', 's8'],
      ['N', 'N'],
      ['s3', 's4'],
    ],
    caption: {
      en: '13 tiles waiting on one more',
      'zh-HK': '13 隻牌，還差一隻',
      'zh-Hans': '13 张牌，还差一张',
    },
    question: {
      en: 'Which tile completes all four groups and the pair for a legal 14-tile win?',
      'zh-HK': '加上哪一隻，就湊齊四組牌和一對眼？',
      'zh-Hans': '加上哪一张，就凑齐四组牌和一对将？',
    },
    choices: [
      {
        label: { en: '2 Bamboo', 'zh-HK': '二索', 'zh-Hans': '二索' },
        tiles: ['s2'],
        feedback: {
          en: '2 Bamboo finishes the 2-3-4 Bamboo sequence, giving you four groups and the North pair.',
          'zh-HK': '二索湊成二、三、四索的順子，四組牌就齊了，北風做眼。',
          'zh-Hans': '二索凑成二、三、四索的顺子，四组牌就齐了，北风做将。',
        },
      },
      {
        label: { en: 'North Wind', 'zh-HK': '北風', 'zh-Hans': '北风' },
        tiles: ['N'],
        feedback: {
          en: 'A third North Wind makes a fourth group, but 3-4 Bamboo is left over and you have no pair.',
          'zh-HK': '三隻北風可以算第四組牌，但剩下的三、四索不是對子，沒有眼，還不能食糊。',
          'zh-Hans': '三张北风可以算第四组牌，但剩下的三、四索不是对子，没有将，还不能和牌。',
        },
      },
      {
        label: { en: '6 Bamboo', 'zh-HK': '六索', 'zh-Hans': '六索' },
        tiles: ['s6'],
        feedback: {
          en: '6 Bamboo does not connect to 3-4 Bamboo. You need 2 or 5 Bamboo to finish the run.',
          'zh-HK': '六索接不上三、四索，要二索或者五索才湊成順子。',
          'zh-Hans': '六索接不上三、四索，要二索或者五索才凑成顺子。',
        },
      },
    ],
    correct: 0,
  },

  // Chapter 3: How a hand plays
  {
    id: 'dealer-turn',
    chapter: HOW_A_HAND_PLAYS,
    title: {
      en: 'Dealer 14 vs. 13-tile hands',
      'zh-HK': '莊家 14 隻，其他人 13 隻',
      'zh-Hans': '庄家 14 张，其他人 13 张',
    },
    body: {
      en: 'The 136 tiles start in face-down stacks called the wall. East, the dealer, starts with 14 tiles and discards first. Others get 13. Normally you draw (take one from the wall), then win or discard (put one face up in the middle).',
      'zh-HK':
        '136 隻牌先蓋着疊成「牌牆」。坐東位的是「莊家」，起手 14 隻牌，先打第一隻；其他三家起手 13 隻。之後輪到誰，誰就從牌牆拿一隻牌，叫「摸牌」；湊齊了就食糊，未齊就打走一隻，翻開放在枱面中間。',
      'zh-Hans':
        '136 张牌先扣着码成“牌墙”。坐东位的是“庄家”，起手 14 张牌，先打第一张；其他三家起手 13 张。之后轮到谁，谁就从牌墙拿一张牌，叫“摸牌”；凑齐了就和牌，没齐就打出一张，翻开放在桌子中间。',
    },
    groups: [
      ['m1', 'm2', 'm3', 'p4', 'p5', 'p6', 's7'],
      ['s8', 's9', 'E', 'E', 'F', 'F'],
    ],
    caption: {
      en: 'A 13-tile hand before your draw',
      'zh-HK': '摸牌之前的 13 隻手牌',
      'zh-Hans': '摸牌之前的 13 张手牌',
    },
    question: {
      en: 'Why does the dealer discard first without drawing?',
      'zh-HK': '為甚麼莊家不用摸牌，就先打一隻？',
      'zh-Hans': '为什么庄家不用摸牌，就先打一张？',
    },
    choices: [
      {
        label: {
          en: 'The dealer already starts with 14 tiles',
          'zh-HK': '莊家起手已經有 14 隻',
          'zh-Hans': '庄家起手已经有 14 张',
        },
        feedback: {
          en: 'Right. The dealer begins with an extra tile, so they discard first to drop to 13.',
          'zh-HK': '莊家起手比別人多一隻，所以先打走一隻，剩下 13 隻。',
          'zh-Hans': '庄家起手比别人多一张，所以先打出一张，剩下 13 张。',
        },
      },
      {
        label: {
          en: 'The dealer skips their first turn',
          'zh-HK': '莊家先停一次',
          'zh-Hans': '庄家先停一次',
        },
        feedback: {
          en: 'The dealer does not skip. They act first by discarding one of their 14 tiles.',
          'zh-HK': '莊家不用停，而且最先行動：從 14 隻牌裏打走一隻。',
          'zh-Hans': '庄家不用停，而且最先行动：从 14 张牌里打出一张。',
        },
      },
      {
        label: {
          en: 'Everyone starts with 14 tiles',
          'zh-HK': '每個人起手都有 14 隻',
          'zh-Hans': '每个人起手都有 14 张',
        },
        feedback: {
          en: 'Only the dealer starts with 14 tiles. The other three players start with 13.',
          'zh-HK': '只有莊家起手 14 隻，其他三家都是 13 隻。',
          'zh-Hans': '只有庄家起手 14 张，其他三家都是 13 张。',
        },
      },
    ],
    correct: 0,
  },
  {
    id: 'direction-river',
    chapter: HOW_A_HAND_PLAYS,
    title: {
      en: 'Turn order and the river',
      'zh-HK': '輪流次序和捨牌',
      'zh-Hans': '轮流次序和舍牌',
    },
    body: {
      en: 'Seats run counter-clockwise from East to the right as South, West, and North. Discards go face-up in the center river, and only the latest discard can be claimed.',
      'zh-HK':
        '四個人逆時針輪流打牌：東家的右邊是南家，然後是西家、北家。打出來的牌翻開放在枱面中間，叫「捨牌」。只有剛剛打出的那一隻，別人才可以拿。',
      'zh-Hans':
        '四个人逆时针轮流打牌：东家的右边是南家，然后是西家、北家。打出来的牌翻开放在桌子中间，叫“舍牌”。只有刚刚打出的那一张，别人才可以拿。',
    },
    groups: [['m9', 'p1', 'N', 's9', 'B', 'm1']],
    caption: {
      en: 'Face-up discards in the river',
      'zh-HK': '枱面中間的捨牌',
      'zh-Hans': '桌子中间的舍牌',
    },
    question: {
      en: 'Why do experienced players watch the river?',
      'zh-HK': '為甚麼有經驗的人會留意捨牌？',
      'zh-Hans': '为什么有经验的人会留意舍牌？',
    },
    choices: [
      {
        label: {
          en: 'To pick up any old discard later',
          'zh-HK': '遲些可以拿之前的捨牌來用',
          'zh-Hans': '晚点可以拿之前的舍牌来用',
        },
        feedback: {
          en: 'You can only claim the tile just discarded right now, not older tiles sitting in the river.',
          'zh-HK': '只有剛剛打出的那一隻可以拿，之前的捨牌都不可以拿。',
          'zh-Hans': '只有刚刚打出的那一张可以拿，之前的舍牌都不能拿。',
        },
      },
      {
        label: {
          en: 'To track which tiles are already gone',
          'zh-HK': '看看哪些牌已經打了出來',
          'zh-Hans': '看看哪些牌已经打了出来',
        },
        feedback: {
          en: 'Exactly. Counting visible copies in the river tells you which tiles might still be left to draw.',
          'zh-HK': '數一數已經看到的牌，就知道哪些牌還有機會摸到。',
          'zh-Hans': '数一数已经看到的牌，就知道哪些牌还有机会摸到。',
        },
      },
      {
        label: {
          en: 'To reverse the turn direction',
          'zh-HK': '可以改變輪流的方向',
          'zh-Hans': '可以改变轮流的方向',
        },
        feedback: {
          en: 'Turn order stays counter-clockwise, passing to the right unless someone claims a discard.',
          'zh-HK': '方向不會變，一直是逆時針輪到右邊那一家。有人拿了捨牌，次序才會跳過去。',
          'zh-Hans': '方向不会变，一直是逆时针轮到右边那一家。有人拿了舍牌，次序才会跳过去。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'win-ways-exhaustion',
    chapter: HOW_A_HAND_PLAYS,
    title: {
      en: 'Two ways to win and exhaustion',
      'zh-HK': '兩種食糊方法，還有流局',
      'zh-Hans': '两种和牌方法，还有流局',
    },
    body: {
      en: "You can win when your drawn 14th tile completes a legal hand, or by claiming another player's discard. If the live wall runs out before anyone wins, the hand ends in a draw.",
      'zh-HK':
        '自己從牌牆摸到最後一隻要的牌，叫「自摸」。用別人剛打出的牌湊齊，也可以食糊，打出那隻牌的人就叫「出沖」。牌牆摸完都沒有人食糊，就是「流局」，沒有人贏。',
      'zh-Hans':
        '自己从牌墙摸到最后一张要的牌，叫“自摸”。用别人刚打出的牌凑齐，也可以和牌，打出那张牌的人就叫“点炮”。牌墙摸完都没有人和牌，就是“流局”，没有人赢。',
    },
    groups: [
      ['m4', 'm5', 'm6'],
      ['p2', 'p3', 'p4'],
      ['s6', 's7', 's8'],
      ['W', 'W', 'W'],
      ['m9', 'm9'],
    ],
    caption: {
      en: 'Complete 14-tile winning hand',
      'zh-HK': '湊齊的 14 隻牌',
      'zh-Hans': '凑齐的 14 张牌',
    },
    question: {
      en: 'What happens if the last playable tile is drawn and discarded with no winner?',
      'zh-HK': '最後一隻牌摸了又打出來，仍然沒有人食糊，會怎樣？',
      'zh-Hans': '最后一张牌摸了又打出来，还是没有人和牌，会怎样？',
    },
    choices: [
      {
        label: {
          en: 'The player with the most pairs wins',
          'zh-HK': '對子最多的人贏',
          'zh-Hans': '对子最多的人赢',
        },
        feedback: {
          en: 'Pairs alone do not win when the wall empties. A complete winning hand is required.',
          'zh-HK': '對子多不算贏，一定要湊齊整副牌才可以食糊。',
          'zh-Hans': '对子多不算赢，一定要凑齐整副牌才能和牌。',
        },
      },
      {
        label: {
          en: 'Discards are shuffled into a new wall',
          'zh-HK': '把捨牌洗過，再疊成牌牆',
          'zh-Hans': '把舍牌洗过，再码成牌墙',
        },
        feedback: {
          en: 'The river is not reshuffled mid-hand. Once the live wall is empty, play stops.',
          'zh-HK': '一局中途不會重新洗牌。牌牆摸完，這一局就結束。',
          'zh-Hans': '一局中途不会重新洗牌。牌墙摸完，这一局就结束。',
        },
      },
      {
        label: {
          en: 'The hand ends in a draw (exhaustion)',
          'zh-HK': '這一局流局',
          'zh-Hans': '这一局流局',
        },
        feedback: {
          en: 'An empty live wall with no winner ends the hand in a draw.',
          'zh-HK': '牌牆摸完又沒有人食糊，就是流局。',
          'zh-Hans': '牌墙摸完又没有人和牌，就是流局。',
        },
      },
    ],
    correct: 2,
  },

  // Chapter 4: Claiming discards
  {
    id: 'chi-vs-peng',
    chapter: CLAIMING_DISCARDS,
    title: {
      en: 'Chi (left only) and Peng (anyone)',
      'zh-HK': ({ chi }) => `「${chi.label}」只限上家，「碰」不限`,
      'zh-Hans': ({ chi }) => `“${chi.label}”只限上家，“碰”不限`,
    },
    body: {
      en: 'Chi claims a sequence from your left neighbor. Peng claims a triplet from anyone. A winning claim takes priority over Peng, which takes priority over Chi. Many English players call them chow and pung.',
      'zh-HK': ({ chi }) =>
        `坐在你左邊的是「上家」。他打出的牌幫你湊成順子，可以叫「${chi.label}」拿過來；哪一家打出的牌幫你湊成刻子，都可以叫「碰」。幾個人要同一隻牌，食糊最優先，其次是「碰」，最後是「${chi.label}」。「吃」和「上」意思一樣，香港的牌枱上多數叫「上」。`,
      'zh-Hans': ({ chi }) =>
        `坐在你左边的是“上家”。他打出的牌帮你凑成顺子，可以叫“${chi.label}”拿过来；哪一家打出的牌帮你凑成刻子，都可以叫“碰”。几个人要同一张牌，和牌最优先，其次是“碰”，最后是“${chi.label}”。“吃”和“上”意思一样，香港人多半叫“上”。`,
    },
    groups: [
      ['m4', 'm5'],
      ['p8', 'p8'],
    ],
    caption: {
      en: '4-5 Characters waits for Chi while 8-8 Dots waits for Peng',
      'zh-HK': ({ chi }) => `四、五萬等着「${chi.label}」，兩隻八筒等着「碰」`,
      'zh-Hans': ({ chi }) => `四、五万等着“${chi.label}”，两张八筒等着“碰”`,
    },
    question: {
      en: 'The player across from you discards 6 Characters. Can you claim it for Chi with 4-5 Characters?',
      'zh-HK': ({ chi }) => `坐在你對面的「對家」打出六萬。你有四、五萬，可以「${chi.label}」嗎？`,
      'zh-Hans': ({ chi }) => `坐在你对面的“对家”打出六万。你有四、五万，可以“${chi.label}”吗？`,
    },
    choices: [
      {
        label: {
          en: 'No, Chi only works from the player on your left',
          'zh-HK': ({ chi }) => `不可以，只可以「${chi.label}」上家的牌`,
          'zh-Hans': ({ chi }) => `不可以，只能“${chi.label}”上家的牌`,
        },
        feedback: {
          en: 'You can only call Chi on the player directly to your left, not across or right.',
          'zh-HK': ({ chi }) =>
            `只可以「${chi.label}」左邊上家的牌，對面的對家和右邊的下家都不行。`,
          'zh-Hans': ({ chi }) => `只能“${chi.label}”左边上家的牌，对面的对家和右边的下家都不行。`,
        },
      },
      {
        label: {
          en: 'Yes, any discard can finish a sequence',
          'zh-HK': '可以，哪一家的牌都可以湊成順子',
          'zh-Hans': '可以，哪一家的牌都可以凑成顺子',
        },
        feedback: {
          en: 'Peng works from any seat, but Chi is restricted to discards from your left neighbor.',
          'zh-HK': ({ chi }) => `哪一家都可以的是「碰」，「${chi.label}」只限上家打出的牌。`,
          'zh-Hans': ({ chi }) => `哪一家都可以的是“碰”，“${chi.label}”只限上家打出的牌。`,
        },
      },
      {
        label: {
          en: 'Yes, as long as it is your last group',
          'zh-HK': '可以，只要這是最後一組牌',
          'zh-Hans': '可以，只要这是最后一组牌',
        },
        feedback: {
          en: 'Even for your final group, Chi is only allowed from your left neighbor unless it wins the hand.',
          'zh-HK': ({ chi }) =>
            `最後一組也一樣，只可以「${chi.label}」上家的牌。但如果拿了就食糊，哪一家打出的都可以拿。`,
          'zh-Hans': ({ chi }) =>
            `最后一组也一样，只能“${chi.label}”上家的牌。但如果拿了就和牌，哪一家打出的都可以拿。`,
        },
      },
    ],
    correct: 0,
  },
  {
    id: 'exposed-meld-no-draw',
    chapter: CLAIMING_DISCARDS,
    title: {
      en: 'Exposed melds and skipping the draw',
      'zh-HK': '拿了別人的牌，就不用摸牌',
      'zh-Hans': '拿了别人的牌，就不用摸牌',
    },
    body: {
      en: 'When you claim Chi or Peng, you place that 3-tile group face-up beside your hand as an exposed meld, then discard one tile right away without drawing. Exposed melds count toward your four groups.',
      'zh-HK': ({ chi }) =>
        `叫了「${chi.label}」或「碰」，那三隻牌就要翻開放在手牌旁邊，叫「副露」。副露也算在四組牌之內。因為已經多了一隻牌，所以不用摸牌，馬上打走一隻。`,
      'zh-Hans': ({ chi }) =>
        `叫了“${chi.label}”或“碰”，那三张牌就要翻开放在手牌旁边，叫“副露”。副露也算在四组牌之内。因为已经多了一张牌，所以不用摸牌，马上打出一张。`,
    },
    groups: [
      ['s2', 's3', 's4'],
      ['m7', 'm7', 'm7'],
    ],
    caption: {
      en: 'Exposed melds sit face-up beside your hand',
      'zh-HK': '翻開放在手牌旁邊的副露',
      'zh-Hans': '翻开放在手牌旁边的副露',
    },
    question: {
      en: 'Right after you claim Peng with two tiles from your hand and one discard, what do you do next?',
      'zh-HK': '你用手上兩隻牌，碰了別人打出的一隻。接着要做甚麼？',
      'zh-Hans': '你用手里两张牌，碰了别人打出的一张。接着要做什么？',
    },
    choices: [
      {
        label: {
          en: 'Draw a tile from the wall, then discard',
          'zh-HK': '從牌牆摸一隻，再打一隻',
          'zh-Hans': '从牌墙摸一张，再打一张',
        },
        feedback: {
          en: 'Claiming the discard already gave you your 14th tile, so you must not draw again.',
          'zh-HK': '碰回來的那隻已經是第 14 隻，不可以再摸。',
          'zh-Hans': '碰来的那张已经是第 14 张，不能再摸。',
        },
      },
      {
        label: {
          en: 'Discard one tile without drawing',
          'zh-HK': '不用摸牌，打走一隻',
          'zh-Hans': '不用摸牌，打出一张',
        },
        feedback: {
          en: 'Right. The claimed tile puts you at 14 effective tiles, so you discard immediately without drawing.',
          'zh-HK': '加上碰回來的那隻，一共有 14 隻，所以不用摸牌，馬上打走一隻。',
          'zh-Hans': '加上碰来的那张，一共有 14 张，所以不用摸牌，马上打出一张。',
        },
      },
      {
        label: {
          en: 'Wait for your next turn to discard',
          'zh-HK': '等下次輪到你才打牌',
          'zh-Hans': '等下次轮到你才打牌',
        },
        feedback: {
          en: 'You cannot hold 14 tiles between turns. Discard right after exposing the meld.',
          'zh-HK': '不可以留着 14 隻牌等下次，翻開副露之後就要馬上打走一隻。',
          'zh-Hans': '不能留着 14 张牌等下次，翻开副露之后就要马上打出一张。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'gang-and-pass',
    chapter: CLAIMING_DISCARDS,
    title: {
      en: 'Gang (four of a kind) and passing',
      'zh-HK': '「槓」和「過」',
      'zh-Hans': '“杠”和“过”',
    },
    body: {
      en: 'Four identical tiles form a Gang (often called kong). A declared four counts as one group, so you draw a replacement tile from the back of the wall, then win or discard. Every claim is optional. You can always Pass.',
      'zh-HK': ({ chi }) =>
        `四隻一模一樣的牌，可以叫「槓」放出來。四隻只算一組牌，所以要從牌牆尾補一隻，然後食糊或者打走一隻。這些都不是一定要叫，「${chi.label}」、「碰」、「槓」也好，食糊也好，不想要就選「過」。`,
      'zh-Hans': ({ chi }) =>
        `四张一模一样的牌，可以叫“杠”放出来。四张只算一组牌，所以要从牌墙尾补一张，然后和牌或者打出一张。这些都不是一定要叫，“${chi.label}”“碰”“杠”也好，和牌也好，不想要就选“过”。`,
    },
    groups: [['p3', 'p3', 'p3', 'p3']],
    caption: {
      en: 'Four identical tiles form a Gang',
      'zh-HK': '四隻一樣的牌，可以槓',
      'zh-Hans': '四张一样的牌，可以杠',
    },
    question: {
      en: 'Why do you draw a replacement tile after declaring a Gang?',
      'zh-HK': '槓了之後，為甚麼要補一隻牌？',
      'zh-Hans': '杠了之后，为什么要补一张牌？',
    },
    choices: [
      {
        label: {
          en: 'To start building a fifth group',
          'zh-HK': '用來湊第五組牌',
          'zh-Hans': '用来凑第五组牌',
        },
        feedback: {
          en: 'You still only need four groups plus a pair. The fourth tile does not add an extra group.',
          'zh-HK': '仍然是四組牌加一對眼，第四隻牌不會多算一組。',
          'zh-Hans': '仍然是四组牌加一对将，第四张牌不会多算一组。',
        },
      },
      {
        label: {
          en: 'Because a declared four counts as one group, so you would be short',
          'zh-HK': '四隻只算一組牌，不補就會少一隻',
          'zh-Hans': '四张只算一组牌，不补就会少一张',
        },
        feedback: {
          en: 'A Gang counts as one group using four tiles, so the replacement draw keeps your count right.',
          'zh-HK': '槓用了四隻牌，但只算一組，補一隻數目才對。',
          'zh-Hans': '杠用了四张牌，但只算一组，补一张数目才对。',
        },
      },
      {
        label: {
          en: 'Only the dealer gets a replacement draw',
          'zh-HK': '只有莊家可以補牌',
          'zh-Hans': '只有庄家可以补牌',
        },
        feedback: {
          en: 'Any player who declares a Gang draws a replacement tile from the back of the wall.',
          'zh-HK': '不論是誰，槓了就要從牌牆尾補一隻。',
          'zh-Hans': '不管是谁，杠了就要从牌墙尾补一张。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'table-calls-faan',
    chapter: CLAIMING_DISCARDS,
    title: {
      en: 'Table calls and minimum faan',
      'zh-HK': '叫牌，以及起糊番數',
      'zh-Hans': '叫牌，以及起和番数',
    },
    body: {
      en: 'At a physical table, call "Chi," "Peng," "Gang," or "Win" aloud before the next player draws, and check local house rules. Many tables require a minimum score (faan) to win, but in this game the minimum faan defaults to 0.',
      'zh-HK': ({ chi, hu }) =>
        `跟朋友在牌枱上打，要在下一家摸牌之前開口叫「${chi.label}」、「碰」、「槓」或「${hu.label}」，各處規矩不同，先問清楚。食糊的牌會計「番」，番數越高，贏得越多。很多枱規定有若干番才可以食糊，叫「起糊番數」；這個遊戲預設是 0 番。`,
      'zh-Hans': ({ chi, hu }) =>
        `跟朋友在牌桌上打，要在下一家摸牌之前开口叫“${chi.label}”“碰”“杠”或“${hu.label}”，各地规矩不同，先问清楚。和牌时会计“番”，番数越高，赢得越多。很多牌桌规定要有若干番才能和牌，叫“起和番数”；这个游戏默认是 0 番。`,
    },
    groups: [
      ['Z', 'Z', 'Z'],
      ['m1', 'm2', 'm3'],
    ],
    caption: {
      en: 'Red Dragon triplet scores 1 faan (default minimum is 0)',
      'zh-HK': '紅中刻子計 1 番（預設 0 番起糊）',
      'zh-Hans': '红中刻子计 1 番（默认 0 番起和）',
    },
    question: {
      en: "With this game's default minimum of 0 faan, what do you need to declare a win?",
      'zh-HK': '這個遊戲預設 0 番起糊，要有甚麼才可以食糊？',
      'zh-Hans': '这个游戏默认 0 番起和，要有什么才能和牌？',
    },
    choices: [
      {
        label: {
          en: 'At least one Dragon or Wind triplet',
          'zh-HK': '最少一組三元牌或風牌的刻子',
          'zh-Hans': '至少一组三元牌或风牌的刻子',
        },
        feedback: {
          en: 'Dragons add bonus faan, but with a 0-faan minimum they are not required to win.',
          'zh-HK': '三元牌刻子可以加番，但 0 番起糊時，沒有也可以食糊。',
          'zh-Hans': '三元牌刻子可以加番，但 0 番起和时，没有也能和牌。',
        },
      },
      {
        label: {
          en: 'No exposed melds at all',
          'zh-HK': '一組副露都沒有',
          'zh-Hans': '一组副露都没有',
        },
        feedback: {
          en: 'You can win with exposed melds or a concealed hand when the minimum faan is 0.',
          'zh-HK': '0 番起糊時，有沒有副露都可以食糊。',
          'zh-Hans': '0 番起和时，有没有副露都能和牌。',
        },
      },
      {
        label: {
          en: 'Any legal 14-tile hand of four groups and a pair',
          'zh-HK': '湊齊 14 隻牌：四組牌加一對眼',
          'zh-Hans': '凑齐 14 张牌：四组牌加一对将',
        },
        feedback: {
          en: 'With 0 minimum faan, any complete 14-tile hand is enough to win.',
          'zh-HK': '0 番起糊時，只要湊齊 14 隻牌就可以食糊。',
          'zh-Hans': '0 番起和时，只要凑齐 14 张牌就能和牌。',
        },
      },
    ],
    correct: 2,
  },

  // Chapter 5: Smart tile choices
  {
    id: 'middle-tiles-pair',
    chapter: SMART_TILE_CHOICES,
    title: {
      en: 'Keep connected middle tiles and pairs',
      'zh-HK': '留住相連的中間牌和對子',
      'zh-Hans': '留住相连的中间牌和对子',
    },
    body: {
      en: 'Middle numbers (3 through 7) connect on both sides to form sequences easily, and a pair gives you the matching two-tile set your hand needs. Edge tiles (1 and 9) only connect on one side, so discard lonely 1s or 9s first.',
      'zh-HK':
        '三至七兩邊都接得上，容易湊成順子；對子可以做眼，食糊少不了它。一和九只有一邊接得上，所以孤單的一和九先打走。',
      'zh-Hans':
        '三到七两边都接得上，容易凑成顺子；对子可以做将，和牌少不了它。一和九只有一边接得上，所以孤零零的一和九先打掉。',
    },
    groups: [['m1'], ['m4', 'm5'], ['s6', 's6']],
    caption: {
      en: 'Lonely 1 vs. connected 4-5 and a pair',
      'zh-HK': '孤單的一萬、相連的四、五萬和一對六索',
      'zh-Hans': '孤零零的一万、相连的四、五万和一对六索',
    },
    question: {
      en: 'You need to discard one tile. Which should go first?',
      'zh-HK': '要打走一隻牌，先打哪一隻？',
      'zh-Hans': '要打出一张牌，先打哪一张？',
    },
    choices: [
      {
        label: { en: '1 Character', 'zh-HK': '一萬', 'zh-Hans': '一万' },
        tiles: ['m1'],
        feedback: {
          en: 'A lone 1 only connects to 2 or 3, whereas 4-5 is two-sided and 6-6 is a pair.',
          'zh-HK': '孤單的一萬只接得上二萬和三萬；四、五萬兩頭都接得上，六索已經成對。',
          'zh-Hans': '孤零零的一万只接得上二万和三万；四、五万两头都接得上，六索已经成对。',
        },
      },
      {
        label: { en: '4 Character', 'zh-HK': '四萬', 'zh-Hans': '四万' },
        tiles: ['m4'],
        feedback: {
          en: 'Dropping 4 breaks your 4-5 sequence starter, which can finish with either 3 or 6.',
          'zh-HK': '四、五萬等三萬或六萬都可以湊成順子，打走四萬就拆散了。',
          'zh-Hans': '四、五万等三万或六万都可以凑成顺子，打掉四万就拆散了。',
        },
      },
      {
        label: { en: '6 Bamboo', 'zh-HK': '六索', 'zh-Hans': '六索' },
        tiles: ['s6'],
        feedback: {
          en: 'Breaking your pair throws away the matching two-tile set your winning hand needs.',
          'zh-HK': '打走六索就拆散了對子，而食糊要有一對眼。',
          'zh-Hans': '打掉六索就拆散了对子，而和牌要有一对将。',
        },
      },
    ],
    correct: 0,
  },
  {
    id: 'honor-vs-pair',
    chapter: SMART_TILE_CHOICES,
    title: {
      en: 'Isolated honor vs. valuable pair',
      'zh-HK': '孤單的番子和有用的對子',
      'zh-Hans': '孤零零的字牌和有用的对子',
    },
    body: {
      en: 'A lone Wind or Dragon cannot form a sequence, so it is harder to use than suited tiles. Discard isolated honors early, but keep a pair of Dragons or your own Wind, since completing that triplet scores bonus faan.',
      'zh-HK':
        '孤單一隻番子湊不成順子，比數字牌難用，早點打走就好。但一對三元牌，或者一對自己的「門風」就要留，湊成刻子可以加番。你坐哪個方位，那款風牌就是你的門風，例如南家的門風是南風。',
      'zh-Hans':
        '孤零零一张字牌凑不成顺子，比数字牌难用，早点打掉就好。但一对三元牌，或者一对自己的“门风”就要留，凑成刻子可以加番。你坐哪个方位，那种风牌就是你的门风，例如南家的门风是南风。',
    },
    groups: [['W'], ['Z', 'Z'], ['p4', 'p5']],
    caption: {
      en: 'Lone West Wind vs. Dragon pair and suited connector',
      'zh-HK': '孤單的西風、一對紅中和相連的四、五筒',
      'zh-Hans': '孤零零的西风、一对红中和相连的四、五筒',
    },
    question: {
      en: 'Which tile should you discard first?',
      'zh-HK': '應該先打哪一隻？',
      'zh-Hans': '应该先打哪一张？',
    },
    choices: [
      {
        label: { en: 'Red Dragon', 'zh-HK': '紅中', 'zh-Hans': '红中' },
        tiles: ['Z'],
        feedback: {
          en: 'Do not break a Red Dragon pair. It can become a scoring triplet or serve as your pair.',
          'zh-HK': '不要拆開一對紅中。它可以湊成有番的刻子，也可以做眼。',
          'zh-Hans': '不要拆开一对红中。它可以凑成有番的刻子，也可以做将。',
        },
      },
      {
        label: { en: 'West Wind', 'zh-HK': '西風', 'zh-Hans': '西风' },
        tiles: ['W'],
        feedback: {
          en: 'Right. A lone Wind cannot form a run, while the Dragon pair and 4-5 Dots are strong shapes.',
          'zh-HK': '孤單的西風湊不成順子，一對紅中和四、五筒都比它有用。',
          'zh-Hans': '孤零零的西风凑不成顺子，一对红中和四、五筒都比它有用。',
        },
      },
      {
        label: { en: '4 Dots', 'zh-HK': '四筒', 'zh-Hans': '四筒' },
        tiles: ['p4'],
        feedback: {
          en: '4-5 Dots is a flexible two-sided connector. Keep it over an isolated Wind.',
          'zh-HK': '四、五筒兩頭都接得上，比孤單的西風有用，要留住。',
          'zh-Hans': '四、五筒两头都接得上，比孤零零的西风有用，要留住。',
        },
      },
    ],
    correct: 1,
  },
  {
    id: 'wait-shapes',
    chapter: SMART_TILE_CHOICES,
    title: {
      en: 'Open-ended vs. edge and inside waits',
      'zh-HK': '兩面、嵌張和邊張',
      'zh-Hans': '两面听、嵌张和边张',
    },
    body: {
      en: 'Not all waits have equal odds. An open-ended wait like 4-5 wins on either 3 or 6 (up to 8 tiles). An inside wait like 4-6 only wins on 5, and an edge wait like 1-2 only wins on 3 (4 tiles).',
      'zh-HK':
        '叫糊時差的是哪種牌，機會可以相差很遠。「兩面」像四、五，等三或六，最多 8 隻。「嵌張」像四、六，只等中間的五；「邊張」像一、二，只等三。這兩種都最多 4 隻。',
      'zh-Hans':
        '听牌时差的是哪种牌，机会可以相差很远。“两面听”像四、五，等三或六，最多 8 张。“嵌张”像四、六，只等中间的五；“边张”像一、二，只等三。这两种都最多 4 张。',
    },
    groups: [
      ['s4', 's5'],
      ['m4', 'm6'],
      ['p1', 'p2'],
    ],
    caption: {
      en: 'Open-ended 4-5 (8 tiles) vs. inside 4-6 or edge 1-2 (4 tiles)',
      'zh-HK': '兩面最多 8 隻，嵌張和邊張最多 4 隻',
      'zh-Hans': '两面听最多 8 张，嵌张和边张最多 4 张',
    },
    question: {
      en: 'Which two-tile shape gives you the most ways to complete a sequence?',
      'zh-HK': '哪兩隻牌湊成順子的機會最多？',
      'zh-Hans': '哪两张牌凑成顺子的机会最多？',
    },
    choices: [
      {
        label: { en: '1-2 Dots', 'zh-HK': '一、二筒', 'zh-Hans': '一、二筒' },
        tiles: ['p1', 'p2'],
        feedback: {
          en: '1-2 is an edge wait that only accepts 3 Dots, half as many outs as an open-ended wait.',
          'zh-HK': '這是邊張，只等三筒，機會只有兩面的一半。',
          'zh-Hans': '这是边张，只等三筒，机会只有两面听的一半。',
        },
      },
      {
        label: { en: '4-6 Characters', 'zh-HK': '四、六萬', 'zh-Hans': '四、六万' },
        tiles: ['m4', 'm6'],
        feedback: {
          en: '4-6 is an inside wait that only accepts 5 Characters (4 copies total).',
          'zh-HK': '這是嵌張，只等中間的五萬，一共 4 隻。',
          'zh-Hans': '这是嵌张，只等中间的五万，一共 4 张。',
        },
      },
      {
        label: { en: '4-5 Bamboo', 'zh-HK': '四、五索', 'zh-Hans': '四、五索' },
        tiles: ['s4', 's5'],
        feedback: {
          en: '4-5 Bamboo is open on both ends, accepting either 3 or 6 Bamboo.',
          'zh-HK': '這是兩面，三索和六索都合用。',
          'zh-Hans': '这是两面听，三索和六索都合用。',
        },
      },
    ],
    correct: 2,
  },
  {
    id: 'pass-breaking-shape',
    chapter: SMART_TILE_CHOICES,
    title: {
      en: 'Pass when claiming breaks a shape',
      'zh-HK': '會拆散好牌，就選「過」',
      'zh-Hans': '会拆散好牌，就选“过”',
    },
    body: {
      en: 'Claiming every discard can trap your hand. Suppose you hold 4-4-5 Bamboo, where you already have a pair and a flexible connector. If you claim Peng on a discarded 4 Bamboo, you lock the triplet and strand the 5 Bamboo alone.',
      'zh-HK':
        '見到有用的牌就拿，有時反而害了自己。例如你有四、四、五索，既有對子，四、五索又可以湊順子。如果碰了別人打出的四索，那組刻子翻開後不能再改，只剩下孤單的五索。',
      'zh-Hans':
        '见到有用的牌就拿，有时反而害了自己。例如你有四、四、五索，既有对子，四、五索又可以凑顺子。如果碰了别人打出的四索，那组刻子翻开后不能再改，只剩下孤零零的五索。',
    },
    groups: [
      ['s4', 's4', 's5'],
      ['p4', 'p5', 'p6', 'p7'],
    ],
    caption: {
      en: '4-4-5 Bamboo (pair plus connector) and 4-5-6-7 Dots (run plus 7)',
      'zh-HK': '對子加五索，順子加七筒',
      'zh-Hans': '对子加五索，顺子加七筒',
    },
    question: {
      en: 'You hold 4-4-5 Bamboo. Someone across discards 4 Bamboo. Why might you Pass?',
      'zh-HK': '你有四、四、五索，對家打出四索。為甚麼可能要選「過」？',
      'zh-Hans': '你有四、四、五索，对家打出四索。为什么可能要选“过”？',
    },
    choices: [
      {
        label: {
          en: 'Claiming Peng breaks your 4-5 sequence option and exposes your hand',
          'zh-HK': '碰了會拆散四、五索，還要翻開手牌',
          'zh-Hans': '碰了会拆散四、五索，还要翻开手牌',
        },
        feedback: {
          en: 'Exposing the 4 Bamboo triplet leaves a lone 5 and reveals your hand, when keeping 4-4-5 gives both pair and run flexibility.',
          'zh-HK':
            '碰了四索，只剩下孤單的五索，別人也看到你的牌。留着四、四、五索，對子和順子都有機會。',
          'zh-Hans':
            '碰了四索，只剩下孤零零的五索，别人也看到你的牌。留着四、四、五索，对子和顺子都有机会。',
        },
      },
      {
        label: {
          en: 'You are not allowed to Peng a tile if you hold 5',
          'zh-HK': '手上有五索，就不可以碰四索',
          'zh-Hans': '手里有五索，就不能碰四索',
        },
        feedback: {
          en: 'You are allowed to Peng, so the choice is strategic. Passing keeps your hand flexible and concealed.',
          'zh-HK': '規則上可以碰，問題是值不值得。選「過」，手牌更靈活，別人也看不到。',
          'zh-Hans': '规则上可以碰，问题是值不值得。选“过”，手牌更灵活，别人也看不到。',
        },
      },
      {
        label: {
          en: 'Passing lets you take two tiles on your next draw',
          'zh-HK': '選「過」，下次可以摸兩隻牌',
          'zh-Hans': '选“过”，下次可以摸两张牌',
        },
        feedback: {
          en: 'Passing does not give a double draw. You pass to protect a better hand shape.',
          'zh-HK': '選「過」不會多摸一隻。不碰，是為了留住更好的牌。',
          'zh-Hans': '选“过”不会多摸一张。不碰，是为了留住更好的牌。',
        },
      },
    ],
    correct: 0,
  },
  {
    id: 'defensive-read',
    chapter: SMART_TILE_CHOICES,
    title: {
      en: 'Basic defensive read',
      'zh-HK': '防守入門：先看捨牌',
      'zh-Hans': '防守入门：先看舍牌',
    },
    body: {
      en: 'In this variant, a tile in discards is not automatically safe. Still, if two North Winds sit in the river and you hold the third, at most one North remains elsewhere. Another player could still win on it for a pair, though it is lower risk.',
      'zh-HK':
        '捨牌裏有過的牌，也不保證安全，別人一樣可以用它來食糊。不過，如果捨牌裏已經有兩隻北風，你手上又有一隻，外面最多只剩一隻。別人仍然可能等北風來做眼，但風險較低。',
      'zh-Hans':
        '舍牌里有过的牌，也不保证安全，别人一样可以用它来和牌。不过，如果舍牌里已经有两张北风，你手里又有一张，外面最多只剩一张。别人仍然可能等北风来做将，但风险较低。',
    },
    groups: [['N', 'N'], ['N'], ['p5']],
    caption: {
      en: 'Two Norths in the river, one North in hand, and an unseen 5 Dots',
      'zh-HK': '捨牌裏兩隻北風、手上一隻北風，還有未出現過的五筒',
      'zh-Hans': '舍牌里两张北风、手里一张北风，还有没出现过的五筒',
    },
    question: {
      en: 'An opponent has three exposed melds and looks close to winning. Which discard is lower risk?',
      'zh-HK': '有一家已經有三組副露，看來快要食糊。打哪一隻風險較低？',
      'zh-Hans': '有一家已经有三组副露，看来快要和牌。打哪一张风险较低？',
    },
    choices: [
      {
        label: {
          en: '5 Dots (unseen middle tile)',
          'zh-HK': '五筒（未出現過的中間牌）',
          'zh-Hans': '五筒（没出现过的中间牌）',
        },
        tiles: ['p5'],
        feedback: {
          en: 'An unseen 5 Dots can complete 3-4, 4-6, 6-7, or a triplet, making it far riskier late in a hand.',
          'zh-HK':
            '別人有三、四筒，四、六筒或者六、七筒，都可以用五筒湊成順子，也可能湊成刻子，越到後段越危險。',
          'zh-Hans':
            '别人有三、四筒，四、六筒或者六、七筒，都可以用五筒凑成顺子，也可能凑成刻子，越到后段越危险。',
        },
      },
      {
        label: {
          en: 'North Wind (third copy in hand, two in river)',
          'zh-HK': '北風（捨牌裏兩隻，手上一隻）',
          'zh-Hans': '北风（舍牌里两张，手里一张）',
        },
        tiles: ['N'],
        feedback: {
          en: 'Right. Even though another player could still need the last North for a pair, only one copy is left, making it lower risk than an unseen 5 Dots.',
          'zh-HK': '別人仍然可能要北風來做眼，但外面只剩一隻，比未出現過的五筒安全。',
          'zh-Hans': '别人仍然可能要北风来做将，但外面只剩一张，比没出现过的五筒安全。',
        },
      },
      {
        label: {
          en: 'Both discards carry the exact same risk',
          'zh-HK': '兩隻的風險一樣',
          'zh-Hans': '两张的风险一样',
        },
        feedback: {
          en: 'Risk is not equal. An unseen middle tile fits many sequences and pairs, whereas only one North Wind remains.',
          'zh-HK': '風險不一樣。很多順子和對子都用得着五筒，北風外面卻只剩一隻。',
          'zh-Hans': '风险不一样。很多顺子和对子都用得着五筒，北风外面却只剩一张。',
        },
      },
    ],
    correct: 1,
  },

  // Chapter 6: Mini-hand practice
  {
    id: 'practice-discard',
    chapter: MINI_HAND_PRACTICE,
    title: {
      en: 'Practice choosing your discard',
      'zh-HK': '練習：打哪一隻？',
      'zh-Hans': '练习：打哪一张？',
    },
    body: {
      en: 'Count all 14 tiles below, find the finished groups, and spot the connected numbers. Pick the discard that leaves your hand one tile away from a win.',
      'zh-HK':
        '數一數下面的 14 隻牌，找出已經湊好的牌組，再看看哪些數字相連。選一隻打走，令這副牌只差一隻就食糊。',
      'zh-Hans':
        '数一数下面的 14 张牌，找出已经凑好的牌组，再看看哪些数字相连。选一张打出，让这副牌只差一张就和牌。',
    },
    groups: [
      ['m2', 'm3', 'm4'],
      ['p5', 'p6'],
      ['s3', 's4', 's5'],
      ['s8', 's8'],
      ['F', 'F', 'F'],
      ['N'],
    ],
    caption: {
      en: '14 tiles before your discard',
      'zh-HK': '打牌之前的 14 隻牌',
      'zh-Hans': '打牌之前的 14 张牌',
    },
    question: {
      en: 'Which tile should you discard?',
      'zh-HK': '應該打走哪一隻？',
      'zh-Hans': '应该打出哪一张？',
    },
    choices: [
      {
        label: { en: 'North Wind', 'zh-HK': '北風', 'zh-Hans': '北风' },
        tiles: ['N'],
        feedback: {
          en: 'Discarding North Wind leaves three finished groups, the 8 Bamboo pair, and an open-ended 5-6 Dots wait for 4 or 7 Dots.',
          'zh-HK':
            '打走北風，就有三組湊好的牌、一對八索，還有五、六筒等着四筒或七筒：這是兩面叫糊。',
          'zh-Hans':
            '打出北风，就有三组凑好的牌、一对八索，还有五、六筒等着四筒或七筒：这就是两面听。',
        },
      },
      {
        label: { en: '5 Dots', 'zh-HK': '五筒', 'zh-Hans': '五筒' },
        tiles: ['p5'],
        feedback: {
          en: 'Discarding 5 Dots breaks your two-sided connector and leaves an isolated North Wind.',
          'zh-HK': '打走五筒，就拆散了兩頭都接得上的五、六筒，還留下孤單的北風。',
          'zh-Hans': '打掉五筒，就拆散了两头都接得上的五、六筒，还留下孤零零的北风。',
        },
      },
      {
        label: { en: '8 Bamboo', 'zh-HK': '八索', 'zh-Hans': '八索' },
        tiles: ['s8'],
        feedback: {
          en: 'Discarding 8 Bamboo breaks your only pair, pushing you further from a winning hand.',
          'zh-HK': '打走八索，就拆散了唯一的對子，離食糊更遠。',
          'zh-Hans': '打掉八索，就拆散了唯一的对子，离和牌更远。',
        },
      },
    ],
    correct: 0,
  },
  {
    id: 'practice-win',
    chapter: MINI_HAND_PRACTICE,
    title: {
      en: 'Practice drawing and recognizing a win',
      'zh-HK': '練習：食糊了嗎？',
      'zh-Hans': '练习：和牌了吗？',
    },
    body: {
      en: 'You discarded North Wind and waited on 4 or 7 Dots. On your next turn, you draw 4 Dots. Look at all 14 tiles grouped below and check whether your hand is complete.',
      'zh-HK':
        '你打走了北風，等四筒或七筒。下一次輪到你，摸到了四筒。看看下面分好組的 14 隻牌，湊齊了沒有？',
      'zh-Hans':
        '你打出了北风，等四筒或七筒。下一次轮到你，摸到了四筒。看看下面分好组的 14 张牌，凑齐了没有？',
    },
    groups: [
      ['m2', 'm3', 'm4'],
      ['p4', 'p5', 'p6'],
      ['s3', 's4', 's5'],
      ['F', 'F', 'F'],
      ['s8', 's8'],
    ],
    caption: {
      en: 'Your 14 tiles after drawing 4 Dots',
      'zh-HK': '摸到四筒之後的 14 隻牌',
      'zh-Hans': '摸到四筒之后的 14 张牌',
    },
    question: {
      en: 'Is this 14-tile hand a legal win?',
      'zh-HK': '這 14 隻牌可以食糊嗎？',
      'zh-Hans': '这 14 张牌可以和牌吗？',
    },
    choices: [
      {
        label: {
          en: 'No, it has three different suits',
          'zh-HK': '不可以，花色有三種',
          'zh-Hans': '不可以，花色有三种',
        },
        feedback: {
          en: 'Winning hands can use multiple suits. Each individual group just needs to stay in one suit.',
          'zh-HK': '食糊的牌可以有幾種花色，只要每組牌自己是同一種花色就可以。',
          'zh-Hans': '和牌可以有几种花色，只要每组牌自己是同一种花色就行。',
        },
      },
      {
        label: {
          en: 'No, Green Dragons need a fourth copy',
          'zh-HK': '不可以，發財還欠第四隻',
          'zh-Hans': '不可以，发财还缺第四张',
        },
        feedback: {
          en: 'Three identical Green Dragons form a complete triplet. Four copies is a Gang, not required to win.',
          'zh-HK': '三隻發財已經是一組刻子。四隻是槓，食糊不一定要有。',
          'zh-Hans': '三张发财已经是一组刻子。四张是杠，和牌不一定要有。',
        },
      },
      {
        label: {
          en: 'Yes, four 3-tile groups plus one pair',
          'zh-HK': '可以，四組牌加一對眼',
          'zh-Hans': '可以，四组牌加一对将',
        },
        feedback: {
          en: 'Congratulations. Three sequences, one Dragon triplet, and the 8 Bamboo pair make a legal 14-tile win.',
          'zh-HK': '恭喜！三組順子、一組發財刻子，再加一對八索做眼，14 隻牌湊齊，自摸食糊。',
          'zh-Hans': '恭喜！三组顺子、一组发财刻子，再加一对八索做将，14 张牌凑齐，自摸和牌。',
        },
      },
    ],
    correct: 2,
  },
];
