import type { Face } from './faces';

export interface CourseStep {
  id: string;
  chapter: string;
  title: string;
  body: string;
  groups: readonly (readonly Face[])[];
  caption?: string;
  question: string;
  choices: readonly { label: string; tiles?: readonly Face[]; feedback: string }[];
  correct: number;
}

export const STEPS: readonly CourseStep[] = [
  // Chapter 1: Table and tiles
  {
    id: 'table-goal',
    chapter: 'Table and tiles',
    title: 'Four players, 14 tiles',
    body: 'Four people play. Your tiles are your hand. A standard win needs four groups of three and one pair.',
    groups: [
      ['m2', 'm3', 'm4'],
      ['p5', 'p6', 'p7'],
      ['s3', 's3', 's3'],
      ['E', 'E', 'E'],
      ['Z', 'Z'],
    ],
    question: 'Which hand are you building?',
    choices: [
      {
        label: 'Fourteen pairs',
        feedback:
          'Not quite. A standard winning hand uses four 3-tile groups and one pair, not 14 pairs.',
      },
      {
        label: 'Four groups of three and a pair',
        feedback:
          'Four 3-tile groups plus one pair equals 14 tiles. Keep your hand hidden and sorted by suit then number.',
      },
      {
        label: 'An empty hand',
        feedback: 'Mahjong is about completing a 14-tile hand, not getting rid of all your tiles.',
      },
    ],
    correct: 1,
  },
  {
    id: 'three-suits',
    chapter: 'Table and tiles',
    title: 'Spotting the three suits',
    body: 'Numbered tiles come in three suits from 1 to 9, called Dots, Bamboo, and Characters. Dots show circles, except 1 Dot shows one large ornate wheel. Bamboo shows sticks, except 1 Bamboo pictures a perched bird.',
    groups: [
      ['p1', 'p2', 'p3'],
      ['s1', 's2', 's3'],
      ['m1', 'm2', 'm3'],
    ],
    caption: 'Dots, Bamboo, and Characters from 1 to 3',
    question: 'Which tile is the 1 of Bamboo?',
    choices: [
      {
        label: 'Large ornate wheel',
        tiles: ['p1'],
        feedback: 'That ornate wheel is 1 Dot. Look for the bird to spot 1 Bamboo.',
      },
      {
        label: 'Two sticks',
        tiles: ['s2'],
        feedback:
          'Two sticks is 2 Bamboo. The 1 Bamboo breaks the pattern with a bird illustration.',
      },
      {
        label: 'Perched bird',
        tiles: ['s1'],
        feedback: 'Right. 1 Bamboo shows a bird instead of a single stick.',
      },
    ],
    correct: 2,
  },
  {
    id: 'characters-suit',
    chapter: 'Table and tiles',
    title: 'Reading 1–9 Characters',
    body: 'You do not need to read Chinese to play Characters. Each Character tile has two stacked marks. The lower symbol (萬) is the same on all nine, while the upper numeral counts from 1 to 9. Compare the upper mark to tell them apart.',
    groups: [['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']],
    caption: 'Upper mark shows 1–9, lower mark shows the Character suit',
    question: 'How do you tell 2 Characters apart from 5 Characters?',
    choices: [
      {
        label: 'Compare the upper numeral above the shared mark',
        feedback:
          'Exactly. The lower symbol stays the same, so the upper numeral tells you the number 1 through 9.',
      },
      {
        label: 'Count the dots around the border',
        feedback:
          'Characters have no border dots. Those belong to the Dots suit, so read the upper numeral instead.',
      },
      {
        label: 'Check the lower symbol, which changes each rank',
        feedback:
          'The lower symbol is identical on all Character tiles. Only the upper numeral changes.',
      },
    ],
    correct: 0,
  },
  {
    id: 'spot-seven-characters',
    chapter: 'Table and tiles',
    title: 'Spot 7 Characters by shape',
    body: 'To spot 7 Characters quickly, look above the shared suit mark for a crossing bar with a long bent stroke sweeping to the right. Compare the three Character tiles below and pick the 7.',
    groups: [['m3', 'm7', 'm9']],
    caption: 'Three Character tiles',
    question: 'Which tile is 7 Characters?',
    choices: [
      {
        label: 'Option A',
        tiles: ['m3'],
        feedback: 'Option A shows three horizontal bars, which is 3 Characters.',
      },
      {
        label: 'Option B',
        tiles: ['m7'],
        feedback: 'Option B has the crossing bar with a long bent stroke for 7 Characters.',
      },
      {
        label: 'Option C',
        tiles: ['m9'],
        feedback: 'Option C is 9 Characters, with a hook curving down and out.',
      },
    ],
    correct: 1,
  },
  {
    id: 'honors-copies',
    chapter: 'Table and tiles',
    title: 'Winds, Dragons, and four copies',
    body: 'Seven honor tiles have no numbers. There are four Winds (East, South, West, North) and three Dragons (Red, Green, and White, a blank or framed tile). Direction names on Winds do not depend on how you turn a tile. Every face has four copies.',
    groups: [
      ['E', 'S', 'W', 'N'],
      ['Z', 'F', 'B'],
    ],
    caption: 'Four Winds and three Dragons (Red, Green, White)',
    question: 'If three Red Dragons are already face-up on the table, how many remain unseen?',
    choices: [
      {
        label: 'Zero',
        feedback:
          'Each tile face has four copies, not three, so one Red Dragon is still out there.',
      },
      {
        label: 'One',
        feedback: 'With four copies of every tile face, three visible leaves one unseen.',
      },
      {
        label: 'Two',
        feedback: 'There are four copies of each tile in total, so three visible leaves just one.',
      },
    ],
    correct: 1,
  },
  {
    id: 'spot-west-wind',
    chapter: 'Table and tiles',
    title: 'Spot West Wind by shape',
    body: 'West Wind, South Wind, and Red Dragon look similar at first glance. To spot West Wind, look for a boxy shape tucked under a flat roof bar at the top of the character. Pick West Wind below.',
    groups: [['S', 'W', 'Z']],
    caption: 'South Wind, West Wind, and Red Dragon',
    question: 'Which tile is West Wind?',
    choices: [
      {
        label: 'Option A',
        tiles: ['S'],
        feedback: 'Option A is South Wind, which has a tall enclosing frame around inner strokes.',
      },
      {
        label: 'Option B',
        tiles: ['Z'],
        feedback: 'Option B is Red Dragon, a narrow vertical line piercing a single box.',
      },
      {
        label: 'Option C',
        tiles: ['W'],
        feedback: 'Option C shows the boxy shape under a flat roof bar for West Wind.',
      },
    ],
    correct: 2,
  },

  // Chapter 2: Pairs and sets
  {
    id: 'building-pair',
    chapter: 'Pairs and sets',
    title: 'Building a pair',
    body: 'A pair is two identical tiles of the same suit and number, or two identical honors. Standard winning hands need one pair. Two different suits with the same number do not make a pair.',
    groups: [
      ['p4', 'p4'],
      ['W', 'W'],
    ],
    caption: 'Two valid pairs',
    question: 'Which two tiles form a legal pair?',
    choices: [
      {
        label: '6 Dots and 6 Bamboo',
        tiles: ['p6', 's6'],
        feedback: 'Different suits do not pair up, even when their numbers match.',
      },
      {
        label: 'South Wind and North Wind',
        tiles: ['S', 'N'],
        feedback: 'Both are Winds, but a pair requires two identical tiles.',
      },
      {
        label: 'White Dragon and White Dragon',
        tiles: ['B', 'B'],
        feedback: 'Yes. Two identical White Dragons form a valid pair.',
      },
    ],
    correct: 2,
  },
  {
    id: 'sequences',
    chapter: 'Pairs and sets',
    title: 'Sequences (runs of three)',
    body: 'A sequence is three consecutive numbers in the same suit, like 4-5-6 of Bamboo. You cannot mix suits, and numbers do not wrap around from 9 back to 1.',
    groups: [
      ['s4', 's5', 's6'],
      ['m7', 'm8', 'm9'],
    ],
    caption: 'Two valid sequences',
    question: 'Which group is a legal sequence?',
    choices: [
      {
        label: '8-9-1 Dots',
        tiles: ['p8', 'p9', 'p1'],
        feedback: 'Sequences cannot wrap around from 9 to 1. The highest run is 7-8-9.',
      },
      {
        label: '3-4-5 Characters',
        tiles: ['m3', 'm4', 'm5'],
        feedback: 'Three consecutive numbers in the same suit make a valid sequence.',
      },
      {
        label: '2 Dots, 3 Bamboo, 4 Characters',
        tiles: ['p2', 's3', 'm4'],
        feedback: 'All three tiles in a sequence must belong to the same suit.',
      },
    ],
    correct: 1,
  },
  {
    id: 'triplets',
    chapter: 'Pairs and sets',
    title: 'Triplets (including honors)',
    body: 'A triplet is three identical tiles, either the same suit and number or three matching honors. Winds and Dragons cannot form sequences because they have no numbers, so you usually use them in triplets or pairs.',
    groups: [
      ['m6', 'm6', 'm6'],
      ['F', 'F', 'F'],
    ],
    caption: 'A numbered triplet and an honor triplet',
    question: 'Which honor group is legal in a standard winning hand?',
    choices: [
      {
        label: 'East, South, West',
        tiles: ['E', 'S', 'W'],
        feedback:
          'Three different Winds do not form a sequence. A standard honor group needs three matching tiles.',
      },
      {
        label: 'Red, Green, White',
        tiles: ['Z', 'F', 'B'],
        feedback: 'Different Dragons cannot form a sequence. You need three of the same Dragon.',
      },
      {
        label: 'Three East Winds',
        tiles: ['E', 'E', 'E'],
        feedback: 'Right. Three identical East Winds form a legal triplet.',
      },
    ],
    correct: 2,
  },
  {
    id: 'complete-hand-missing',
    chapter: 'Pairs and sets',
    title: 'Spot the missing tile',
    body: 'Rare special hands exist, though a standard winning hand has four 3-tile groups and one pair. When 13 tiles leave you needing just one more, you are waiting to win. In these 13 tiles, three groups and a pair are finished.',
    groups: [
      ['m2', 'm3', 'm4'],
      ['p6', 'p7', 'p8'],
      ['s8', 's8', 's8'],
      ['N', 'N'],
      ['s3', 's4'],
    ],
    caption: '13 tiles waiting on one more',
    question: 'Which tile completes all four groups and the pair for a legal 14-tile win?',
    choices: [
      {
        label: '2 Bamboo',
        tiles: ['s2'],
        feedback:
          '2 Bamboo finishes the 2-3-4 Bamboo sequence, giving you four groups and the North pair.',
      },
      {
        label: 'North Wind',
        tiles: ['N'],
        feedback:
          'A third North Wind leaves 3-4 Bamboo unfinished, so you would not have four complete groups.',
      },
      {
        label: '6 Bamboo',
        tiles: ['s6'],
        feedback:
          '6 Bamboo does not connect to 3-4 Bamboo. You need 2 or 5 Bamboo to finish the run.',
      },
    ],
    correct: 0,
  },

  // Chapter 3: How a hand plays
  {
    id: 'dealer-turn',
    chapter: 'How a hand plays',
    title: 'Dealer 14 vs. 13-tile hands',
    body: 'The 136 tiles start in face-down stacks called the wall. East, the dealer, starts with 14 tiles and discards first. Others get 13. Normally you draw (take one from the wall), then win or discard (put one face up in the middle).',
    groups: [
      ['m1', 'm2', 'm3', 'p4', 'p5', 'p6', 's7'],
      ['s8', 's9', 'E', 'E', 'F', 'F'],
    ],
    caption: 'A 13-tile hand before your draw',
    question: 'Why does the dealer discard first without drawing?',
    choices: [
      {
        label: 'The dealer already starts with 14 tiles',
        feedback:
          'Right. The dealer begins with an extra tile, so they discard first to drop to 13.',
      },
      {
        label: 'The dealer skips their first turn',
        feedback: 'The dealer does not skip. They act first by discarding one of their 14 tiles.',
      },
      {
        label: 'Everyone starts with 14 tiles',
        feedback: 'Only the dealer starts with 14 tiles. The other three players start with 13.',
      },
    ],
    correct: 0,
  },
  {
    id: 'direction-river',
    chapter: 'How a hand plays',
    title: 'Turn order and the river',
    body: 'Seats run counter-clockwise from East to the right as South, West, and North. Discards go face-up in the center river, and only the latest discard can be claimed.',
    groups: [['m9', 'p1', 'N', 's9', 'B', 'm1']],
    caption: 'Face-up discards in the river',
    question: 'Why do experienced players watch the river?',
    choices: [
      {
        label: 'To pick up any old discard later',
        feedback:
          'You can only claim the tile just discarded right now, not older tiles sitting in the river.',
      },
      {
        label: 'To track which tiles are already gone',
        feedback:
          'Exactly. Counting visible copies in the river tells you which tiles might still be left to draw.',
      },
      {
        label: 'To reverse the turn direction',
        feedback:
          'Turn order stays counter-clockwise, passing to the right unless someone claims a discard.',
      },
    ],
    correct: 1,
  },
  {
    id: 'win-ways-exhaustion',
    chapter: 'How a hand plays',
    title: 'Two ways to win and exhaustion',
    body: "You can win when your drawn 14th tile completes a legal hand, or by claiming another player's discard. If the live wall runs out before anyone wins, the hand ends in a draw.",
    groups: [
      ['m4', 'm5', 'm6'],
      ['p2', 'p3', 'p4'],
      ['s6', 's7', 's8'],
      ['W', 'W', 'W'],
      ['m9', 'm9'],
    ],
    caption: 'Complete 14-tile winning hand',
    question: 'What happens if the last playable tile is drawn and discarded with no winner?',
    choices: [
      {
        label: 'The player with the most pairs wins',
        feedback:
          'Pairs alone do not win when the wall empties. A complete winning hand is required.',
      },
      {
        label: 'Discards are shuffled into a new wall',
        feedback: 'The river is not reshuffled mid-hand. Once the live wall is empty, play stops.',
      },
      {
        label: 'The hand ends in a draw (exhaustion)',
        feedback: 'An empty live wall with no winner ends the hand in a draw.',
      },
    ],
    correct: 2,
  },

  // Chapter 4: Claiming discards
  {
    id: 'chi-vs-peng',
    chapter: 'Claiming discards',
    title: 'Chi (left only) and Peng (anyone)',
    body: 'Chi claims a sequence from your left neighbor. Peng claims a triplet from anyone. A winning claim takes priority over Peng, which takes priority over Chi. Many English players call them chow and pung.',
    groups: [
      ['m4', 'm5'],
      ['p8', 'p8'],
    ],
    caption: '4-5 Characters waits for Chi while 8-8 Dots waits for Peng',
    question:
      'The player across from you discards 6 Characters. Can you claim it for Chi with 4-5 Characters?',
    choices: [
      {
        label: 'No, Chi only works from the player on your left',
        feedback: 'You can only call Chi on the player directly to your left, not across or right.',
      },
      {
        label: 'Yes, any discard can finish a sequence',
        feedback:
          'Only Peng works from any seat. Chi is restricted to discards from your left neighbor.',
      },
      {
        label: 'Yes, as long as it is your last group',
        feedback:
          'Even for your final group, Chi is only allowed from your left neighbor unless it wins the hand.',
      },
    ],
    correct: 0,
  },
  {
    id: 'exposed-meld-no-draw',
    chapter: 'Claiming discards',
    title: 'Exposed melds and skipping the draw',
    body: 'When you claim Chi or Peng, you place that 3-tile group face-up beside your hand as an exposed meld, then discard one tile right away without drawing. Exposed melds count toward your four groups.',
    groups: [
      ['s2', 's3', 's4'],
      ['m7', 'm7', 'm7'],
    ],
    caption: 'Exposed melds sit face-up beside your hand',
    question:
      'Right after you claim Peng with two tiles from your hand and one discard, what do you do next?',
    choices: [
      {
        label: 'Draw a tile from the wall, then discard',
        feedback:
          'Claiming the discard already gave you your 14th tile, so you must not draw again.',
      },
      {
        label: 'Discard one tile without drawing',
        feedback:
          'Right. The claimed tile puts you at 14 effective tiles, so you discard immediately without drawing.',
      },
      {
        label: 'Wait for your next turn to discard',
        feedback: 'You cannot hold 14 tiles between turns. Discard right after exposing the meld.',
      },
    ],
    correct: 1,
  },
  {
    id: 'gang-and-pass',
    chapter: 'Claiming discards',
    title: 'Gang (four of a kind) and passing',
    body: 'Four identical tiles form a Gang (often called kong). A declared four counts as one group, so you draw a replacement tile from the back of the wall, then win or discard. Every claim is optional. You can always Pass.',
    groups: [['p3', 'p3', 'p3', 'p3']],
    caption: 'Four identical tiles form a Gang',
    question: 'Why do you draw a replacement tile after declaring a Gang?',
    choices: [
      {
        label: 'To start building a fifth group',
        feedback:
          'You still only need four groups plus a pair. The fourth tile does not add an extra group.',
      },
      {
        label: 'Because a declared four counts as one group, so you would be short',
        feedback:
          'A Gang counts as one group using four tiles, so the replacement draw keeps your count right.',
      },
      {
        label: 'Only the dealer gets a replacement draw',
        feedback:
          'Any player who declares a Gang draws a replacement tile from the back of the wall.',
      },
    ],
    correct: 1,
  },
  {
    id: 'table-calls-faan',
    chapter: 'Claiming discards',
    title: 'Table calls and minimum faan',
    body: 'At a physical table, call "Chi," "Peng," "Gang," or "Win" aloud before the next player draws, and check local house rules. Many tables require a minimum score (faan) to win, but in this game the minimum faan defaults to 0.',
    groups: [
      ['Z', 'Z', 'Z'],
      ['m1', 'm2', 'm3'],
    ],
    caption: 'Red Dragon triplet scores 1 faan (default minimum is 0)',
    question: "With this game's default minimum of 0 faan, what do you need to declare a win?",
    choices: [
      {
        label: 'At least one Dragon or Wind triplet',
        feedback: 'Dragons add bonus faan, but with a 0-faan minimum they are not required to win.',
      },
      {
        label: 'No exposed melds at all',
        feedback: 'You can win with exposed melds or a concealed hand when the minimum faan is 0.',
      },
      {
        label: 'Any legal 14-tile hand of four groups and a pair',
        feedback: 'With 0 minimum faan, any complete 14-tile hand is enough to win.',
      },
    ],
    correct: 2,
  },

  // Chapter 5: Smart tile choices
  {
    id: 'middle-tiles-pair',
    chapter: 'Smart tile choices',
    title: 'Keep connected middle tiles and pairs',
    body: 'Middle numbers (3 through 7) connect on both sides to form sequences easily, and a pair gives you the matching two-tile set your hand needs. Edge tiles (1 and 9) only connect on one side, so discard lonely 1s or 9s first.',
    groups: [['m1'], ['m4', 'm5'], ['s6', 's6']],
    caption: 'Lonely 1 vs. connected 4-5 and a pair',
    question: 'You need to discard one tile. Which should go first?',
    choices: [
      {
        label: '1 Character',
        tiles: ['m1'],
        feedback: 'A lone 1 only connects to 2 or 3, whereas 4-5 is two-sided and 6-6 is a pair.',
      },
      {
        label: '4 Character',
        tiles: ['m4'],
        feedback:
          'Dropping 4 breaks your 4-5 sequence starter, which can finish with either 3 or 6.',
      },
      {
        label: '6 Bamboo',
        tiles: ['s6'],
        feedback:
          'Breaking your pair throws away the matching two-tile set your winning hand needs.',
      },
    ],
    correct: 0,
  },
  {
    id: 'honor-vs-pair',
    chapter: 'Smart tile choices',
    title: 'Isolated honor vs. valuable pair',
    body: 'A lone Wind or Dragon cannot form a sequence, so it is harder to use than suited tiles. Discard isolated honors early, but keep a pair of Dragons or your own Wind, since completing that triplet scores bonus faan.',
    groups: [['W'], ['Z', 'Z'], ['p4', 'p5']],
    caption: 'Lone West Wind vs. Dragon pair and suited connector',
    question: 'Which tile should you discard first?',
    choices: [
      {
        label: 'Red Dragon',
        tiles: ['Z'],
        feedback:
          'Do not break a Red Dragon pair. It can become a scoring triplet or serve as your pair.',
      },
      {
        label: 'West Wind',
        tiles: ['W'],
        feedback:
          'Right. A lone Wind cannot form a run, while the Dragon pair and 4-5 Dots are strong shapes.',
      },
      {
        label: '4 Dots',
        tiles: ['p4'],
        feedback: '4-5 Dots is a flexible two-sided connector. Keep it over an isolated Wind.',
      },
    ],
    correct: 1,
  },
  {
    id: 'wait-shapes',
    chapter: 'Smart tile choices',
    title: 'Open-ended vs. edge and inside waits',
    body: 'Not all waits have equal odds. An open-ended wait like 4-5 wins on either 3 or 6 (up to 8 tiles). An inside wait like 4-6 only wins on 5, and an edge wait like 1-2 only wins on 3 (4 tiles).',
    groups: [
      ['s4', 's5'],
      ['m4', 'm6'],
      ['p1', 'p2'],
    ],
    caption: 'Open-ended 4-5 (8 tiles) vs. inside 4-6 or edge 1-2 (4 tiles)',
    question: 'Which two-tile shape gives you the most ways to complete a sequence?',
    choices: [
      {
        label: '1-2 Dots',
        tiles: ['p1', 'p2'],
        feedback:
          '1-2 is an edge wait that only accepts 3 Dots, half as many outs as an open-ended wait.',
      },
      {
        label: '4-6 Characters',
        tiles: ['m4', 'm6'],
        feedback: '4-6 is an inside wait that only accepts 5 Characters (4 copies total).',
      },
      {
        label: '4-5 Bamboo',
        tiles: ['s4', 's5'],
        feedback: '4-5 Bamboo is open on both ends, accepting either 3 or 6 Bamboo.',
      },
    ],
    correct: 2,
  },
  {
    id: 'pass-breaking-shape',
    chapter: 'Smart tile choices',
    title: 'Pass when claiming breaks a shape',
    body: 'Claiming every discard can trap your hand. Suppose you hold 4-4-5 Bamboo, where you already have a pair and a flexible connector. If you claim Peng on a discarded 4 Bamboo, you lock the triplet and strand the 5 Bamboo alone.',
    groups: [
      ['s4', 's4', 's5'],
      ['p4', 'p5', 'p6', 'p7'],
    ],
    caption: '4-4-5 Bamboo (pair plus connector) and 4-5-6-7 Dots (run plus 7)',
    question: 'You hold 4-4-5 Bamboo. Someone across discards 4 Bamboo. Why might you Pass?',
    choices: [
      {
        label: 'Claiming Peng breaks your 4-5 sequence option and exposes your hand',
        feedback:
          'Exposing the 4 Bamboo triplet leaves a lone 5 and reveals your hand, when keeping 4-4-5 gives both pair and run flexibility.',
      },
      {
        label: 'You are not allowed to Peng a tile if you hold 5',
        feedback:
          'You are allowed to Peng, so the choice is strategic. Passing keeps your hand flexible and concealed.',
      },
      {
        label: 'Passing lets you take two tiles on your next draw',
        feedback: 'Passing does not give a double draw. You pass to protect a better hand shape.',
      },
    ],
    correct: 0,
  },
  {
    id: 'defensive-read',
    chapter: 'Smart tile choices',
    title: 'Basic defensive read',
    body: 'In this variant, a tile in discards is not automatically safe. Still, if two North Winds sit in the river and you hold the third, at most one North remains elsewhere. Another player could still win on it for a pair, though it is lower risk.',
    groups: [['N', 'N'], ['N'], ['p5']],
    caption: 'Two Norths in the river, one North in hand, and an unseen 5 Dots',
    question:
      'An opponent has three exposed melds and looks close to winning. Which discard is lower risk?',
    choices: [
      {
        label: '5 Dots (unseen middle tile)',
        tiles: ['p5'],
        feedback:
          'An unseen 5 Dots can complete 3-4, 4-6, 6-7, or a triplet, making it far riskier late in a hand.',
      },
      {
        label: 'North Wind (third copy in hand, two in river)',
        tiles: ['N'],
        feedback:
          'Right. Even though another player could still need the last North for a pair, only one copy is left, making it lower risk than an unseen 5 Dots.',
      },
      {
        label: 'Both discards carry the exact same risk',
        feedback:
          'Risk is not equal. An unseen middle tile fits many sequences and pairs, whereas only one North Wind remains.',
      },
    ],
    correct: 1,
  },

  // Chapter 6: Mini-hand practice
  {
    id: 'practice-discard',
    chapter: 'Mini-hand practice',
    title: 'Practice choosing your discard',
    body: 'Count all 14 tiles below, find the finished groups, and spot the connected numbers. Pick the discard that leaves your hand one tile away from a win.',
    groups: [
      ['m2', 'm3', 'm4'],
      ['p5', 'p6'],
      ['s3', 's4', 's5'],
      ['s8', 's8'],
      ['F', 'F', 'F'],
      ['N'],
    ],
    caption: '14 tiles before your discard',
    question: 'Which tile should you discard?',
    choices: [
      {
        label: 'North Wind',
        tiles: ['N'],
        feedback:
          'Discarding North Wind leaves three finished groups, the 8 Bamboo pair, and an open-ended 5-6 Dots wait for 4 or 7 Dots.',
      },
      {
        label: '5 Dots',
        tiles: ['p5'],
        feedback:
          'Discarding 5 Dots breaks your two-sided connector and leaves an isolated North Wind.',
      },
      {
        label: '8 Bamboo',
        tiles: ['s8'],
        feedback:
          'Discarding 8 Bamboo breaks your only pair, pushing you further from a winning hand.',
      },
    ],
    correct: 0,
  },
  {
    id: 'practice-win',
    chapter: 'Mini-hand practice',
    title: 'Practice drawing and recognizing a win',
    body: 'You discarded North Wind and waited on 4 or 7 Dots. On your next turn, you draw 4 Dots. Look at all 14 tiles grouped below and check whether your hand is complete.',
    groups: [
      ['m2', 'm3', 'm4'],
      ['p4', 'p5', 'p6'],
      ['s3', 's4', 's5'],
      ['F', 'F', 'F'],
      ['s8', 's8'],
    ],
    caption: 'Your 14 tiles after drawing 4 Dots',
    question: 'Is this 14-tile hand a legal win?',
    choices: [
      {
        label: 'No, it has two different suits',
        feedback:
          'Winning hands can use multiple suits. Each individual group just needs to stay in one suit.',
      },
      {
        label: 'No, Green Dragons need a fourth copy',
        feedback:
          'Three identical Green Dragons form a complete triplet. Four copies is a Gang, not required to win.',
      },
      {
        label: 'Yes, four 3-tile groups plus one pair',
        feedback:
          'Congratulations. Three sequences, one Dragon triplet, and the 8 Bamboo pair make a legal 14-tile win.',
      },
    ],
    correct: 2,
  },
];
