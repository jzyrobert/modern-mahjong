/** A phrase that can take a link or emphasis without injecting markup. */
type Phrase = [before: string, focus: string, after: string];
type Term = [label: string, explanation: string];

export const EN = {
  skip: 'Skip to rules',
  brand: 'Modern Mahjong',
  nav: 'Main',
  how: 'How to play',
  scoring: 'Scoring',
  play: 'Play now',
  game: 'Hong Kong mahjong',
  contents: 'On this page',
  top: 'Back to top ↑',
  language: 'Language',
  tryHand: 'Try this hand in the calculator',
  handAlt:
    'One to three characters, four to six dots, two to four bamboo, three red dragons and two East winds.',
  learn: {
    title: 'How to Play Hong Kong Mahjong',
    description:
      'Learn the tiles, build a winning hand and find out when to claim a discard. Practise Hong Kong mahjong in your browser.',
    heading: 'How to play',
    intro: [
      'Be the first of four players to complete a winning hand. Start with the most common shape, ',
      'four sets and a pair',
      '.',
    ] as Phrase,
    primary: 'Start the course',
    secondary: 'Tile reference',
    example: 'A winning hand',
    caption: 'Three runs, three red dragons and a pair of East winds.',
    sections: {
      tiles: 'Meet the tiles',
      turn: 'Take a turn',
      claims: 'Claim a discard',
      win: 'Declare a win',
      faan: 'Count your faan',
    },
    tiles: 'This game uses 136 tiles. There are four copies of each of the 34 designs.',
    groups: [
      [
        'Suits',
        'Characters, dots and bamboo are each numbered 1 to 9. A run uses three consecutive numbers from the same suit.',
      ],
      [
        'Winds',
        'East, South, West and North mark the four seats. Each round also has its own wind.',
      ],
      ['Dragons', 'Red, green and white. A set of three matching dragons earns 1 faan.'],
    ] as Term[],
    honors: [
      'Winds and dragons are called ',
      'honors',
      '. You can form matching sets with them. Only suited tiles can make runs.',
    ] as Phrase,
    turn: 'East deals and starts with 14 tiles. Everyone else gets 13. East discards first, then play moves counterclockwise.',
    steps: [
      ['Draw', ' one tile from the face-down wall.'],
      [
        'Check for a win.',
        ' If this tile completes your hand and you meet the table minimum, you can declare a self-draw win.',
      ],
      [
        'Discard',
        ' one tile face up if you keep playing. The next player takes a turn unless someone claims your discard.',
      ],
    ] as Term[],
    claims:
      'When another player discards a tile you need, you can claim it to complete a set. Your choice depends on who discarded it and what you hold.',
    actions: [
      [
        'Chi',
        'Make a run, such as 4, 5 and 6 dots. You can only claim from the player on your left.',
      ],
      ['Peng', 'Make a triplet of identical tiles. You can claim from any player.'],
      [
        'Gang',
        'Make a set of four identical tiles, also called a kong. Draw a replacement after declaring it. On your own turn you can also declare four matching tiles as a concealed gang, or add a fourth tile to an open peng.',
      ],
    ] as Term[],
    pass: [
      'Show the claimed set to the table and discard to end your turn. Choose ',
      'Pass',
      ' if you want to keep your hand concealed or wait for a different tile.',
    ] as Phrase,
    shape:
      'A standard hand has four sets and one pair of matching tiles. It usually contains 14 tiles. Each gang adds one extra tile and still counts as one set.',
    win: 'You can win on your own draw or on another player’s discard. A winning claim takes priority over a set. If the live wall runs out first, the hand ends in a draw.',
    special: [
      'Two special hands, ',
      'seven pairs and thirteen orphans',
      ', follow different shapes. Both are on by default. Check the table rules before building one.',
    ] as Phrase,
    faan: [
      'Each scoring pattern adds ',
      'faan',
      '. The default minimum is 0. If your table raises it, your finished hand needs at least that many faan to win.',
    ] as Phrase,
    total: [
      'Suppose you draw a second East wind in the example above without claiming a set. You earn 1 faan for self-draw, 1 for a concealed hand and 1 for the red dragon triplet. That gives you ',
      '3 faan',
      '.',
    ] as Phrase,
    next: 'Ready to try a hand?',
    body: 'Practise against three bots offline or start a table with friends. You can play in your browser without an account.',
    start: 'Play Modern Mahjong',
    more: 'Scoring guide',
  },
  score: {
    title: 'Hong Kong Mahjong Scoring and Faan Table',
    description:
      'Check the faan value of each Hong Kong mahjong pattern. See how the example scores, then test your own hand in the calculator.',
    heading: 'Scoring in faan',
    intro:
      'Faan measure the value of a winning hand. Add the patterns you score, then apply the table’s cap. You need to meet the table minimum to win.',
    primary: 'Calculate a hand',
    secondary: 'All 33 patterns',
    example: 'A 3 faan hand',
    caption: 'Self-draw (1) + concealed hand (1) + red dragon triplet (1).',
    sections: {
      winning: 'Winning conditions',
      composition: 'Hand composition',
      honors: 'Honors',
      shapes: 'Hand structure',
      blessings: 'Blessings',
    },
    extended: [
      'Modern Mahjong scores 33 patterns. The four marked ',
      'Extended',
      ' apply when the table enables extended scoring. Some patterns replace a lower bonus. The calculator shows which ones combine.',
    ] as Phrase,
    payout:
      'The default table has a 0 faan minimum. With linear scoring, the winner gains one point per faan. The host can also choose Hong Kong doubling or set a scoring cap.',
    pattern: 'Pattern',
    points: 'Faan',
    unit: ' faan',
    when: 'When it applies',
    next: 'Put the patterns to work',
    body: 'Try a daily puzzle or build a hand in the calculator to see which patterns combine.',
    start: 'Daily puzzle',
    more: 'Hand calculator',
  },
};

export type GuideCopy = typeof EN;
