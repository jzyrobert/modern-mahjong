import {
  type Action,
  type Event,
  type GameState,
  type Honor,
  type Tile as MTile,
  type Meld,
  type Seat,
  type Suit,
  emptyState,
  reduce,
} from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type LobbyState, useGame } from '../../state/game';
import { QUIET_MS, watchTable } from './tableSpeech';

const player = (seat: Seat, displayName: string): PublicPlayer => ({
  seat,
  playerId: `p${seat}`,
  displayName,
  isBot: seat > 0,
  connected: true,
});
const lobby = {
  players: [player(0, 'Ann'), player(1, 'Ben'), player(2, 'Cat'), player(3, 'Dan')],
} as LobbyState;

const SUITS: Record<string, Suit> = { m: 'man', p: 'pin', s: 'sou' };
/** `5p` or `Z`, with `copy` telling apart tiles of one face. */
const t = (code: string, copy: 0 | 1 | 2 | 3 = 0): MTile =>
  code.length === 2
    ? { kind: 'suit', suit: SUITS[code[1]!]!, rank: Number(code[0]) as 1, copy }
    : { kind: 'honor', honor: code as Honor, copy };
const hand = (...codes: string[]): MTile[] => {
  const seen: Record<string, number> = {};
  return codes.map((code) => {
    seen[code] = (seen[code] ?? -1) + 1;
    return t(code, seen[code] as 0);
  });
};

/** Hands that can claim nothing but what a test gives them. */
const DULL = ['1m', '1m', '9m', '9m', '1s', '1s', '9s', '9s', 'E', 'S', 'W', 'N', 'F'];

let said: string[];
let urgent: string[];
let stop: () => void;

function listen(withResult = false) {
  stop = watchTable((text, now) => (now ? urgent : said).push(text), withResult);
}

/** What the wire router does with one message from the server. */
async function hear(state: GameState, events: Event[] = []) {
  useGame.getState().setState(state, 0);
  if (events.length > 0) useGame.getState().appendEvents(events);
  await vi.advanceTimersByTimeAsync(0);
}

async function play(action: Action) {
  const { state, events } = reduce(useGame.getState().state!, action);
  await hear(state, events);
}

const dealt = reduce(emptyState(), { t: 'startHand', seed: 42 }).state;
function table(over: Partial<GameState>): GameState {
  return {
    ...dealt,
    dealer: 0,
    phase: 'turn',
    hasDrawn: false,
    drewThisTurn: false,
    hands: { 0: hand(...DULL), 1: hand(...DULL), 2: hand(...DULL), 3: hand(...DULL) },
    ...over,
  };
}
/** The tile `seat` draws next. */
const onTop = (state: GameState, tile: MTile): GameState => ({
  ...state,
  wall: [...state.wall.slice(0, -1), tile],
});

beforeEach(() => {
  vi.useFakeTimers();
  said = [];
  urgent = [];
  useGame.setState({ lobby });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  useGame.getState().reset();
  useGame.getState().setSettings({ locale: 'en', terminology: 'mandarin' });
});

test('a round at bot speed is one message that ends with your turn', async () => {
  await hear(
    table({ turn: 0, hasDrawn: true, hands: { ...table({}).hands, 0: hand(...DULL, '5p') } }),
  );
  listen();
  await vi.advanceTimersByTimeAsync(0);
  // Said together with the live region, it would not be read.
  expect(said).toEqual([]);
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(said).toEqual(['Your turn · discard.']);
  said = [];

  await play({ t: 'discard', seat: 0, tile: t('5p') });
  for (const [seat, tile] of [
    [1, t('5p', 1)],
    [2, t('6p')],
    [3, t('7p')],
  ] as const) {
    await vi.advanceTimersByTimeAsync(400);
    await hear(onTop(useGame.getState().state!, tile));
    await play({ t: 'draw', seat });
    await play({ t: 'discard', seat, tile });
  }
  expect(said).toEqual([
    'You discarded 5 pin. Ben discarded 5 pin. Cat discarded 6 pin. Dan discarded 7 pin. Your turn · draw.',
  ]);
  expect(urgent).toEqual([]);
});

test('slower moves are read as they happen, and the tile you draw once', async () => {
  await hear(
    onTop(
      table({ turn: 3, hasDrawn: true, hands: { ...table({}).hands, 3: hand(...DULL, '5p') } }),
      t('2s'),
    ),
  );
  listen();
  await play({ t: 'discard', seat: 3, tile: t('5p') });
  expect(said).toEqual(['Dan discarded 5 pin. Your turn · draw.']);
  await play({ t: 'draw', seat: 0 });
  expect(said.slice(1)).toEqual(['You drew 2 sou.']);
  await play({ t: 'discard', seat: 0, tile: t('2s') });
  expect(said).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(said.slice(2)).toEqual(['You discarded 2 sou.']);
});

test('a claim is offered at once, with the tile, the choices and the time', async () => {
  const mine = hand('5p', '5p', '4p', '6p', '1m', '9m', 'F', '1s', '9s', 'E', 'S', 'W', 'N');
  await hear(
    table({
      turn: 3,
      hasDrawn: true,
      rules: { ...dealt.rules, claimHardWindowMs: 12_000 },
      hands: { ...table({}).hands, 0: mine, 3: [...hand(...DULL), t('5p', 3)] },
    }),
  );
  listen();
  await play({ t: 'discard', seat: 3, tile: t('5p', 3) });
  expect(urgent).toEqual([
    'Dan discarded 5 pin. You can choose: Peng, Chi, Pass. 12 seconds to decide.',
  ]);
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(said).toEqual([]);

  await play({ t: 'declareClaim', seat: 0, claim: { kind: 'peng' } });
  await play({ t: 'resolveClaims', nowMs: Date.now() + 60_000 });
  expect(urgent).toHaveLength(1);
  expect(said).toEqual(['You called peng on 5 pin. Your turn · discard.']);
});

test('a claim offered on the heels of other moves comes after them, in one message', async () => {
  const mine = hand('5p', '5p', '1m', '9m', 'F', 'Z', 'B', '1s', '9s', 'E', 'S', 'W', 'N');
  await hear(
    table({
      turn: 1,
      hasDrawn: true,
      hands: { ...table({}).hands, 0: mine, 1: [...hand(...DULL), t('8s')] },
    }),
  );
  listen();
  await play({ t: 'discard', seat: 1, tile: t('8s') });
  await hear(onTop(useGame.getState().state!, t('5p', 3)));
  await play({ t: 'draw', seat: 2 });
  await play({ t: 'discard', seat: 2, tile: t('5p', 3) });
  expect(urgent).toEqual([
    expect.stringMatching(
      /^Ben discarded 8 sou\. Cat discarded 5 pin\. You can choose: Peng, Pass\./,
    ),
  ]);
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(said).toEqual([]);
});

test('a gang that can be robbed is named once, however long the others take', async () => {
  const waiting = hand('1m', '1m', '1m', '3s', '3s', '3s', 'E', 'E', 'E', '2p', '2p', '7p', '8p');
  await hear(
    table({
      turn: 2,
      hasDrawn: true,
      drewThisTurn: true,
      rules: { ...dealt.rules, faanMin: 0 },
      hands: {
        0: waiting,
        1: waiting,
        2: [...hand(...DULL.slice(3)), t('9p', 3)],
        3: hand(...DULL),
      },
      melds: { ...dealt.melds, 2: [{ kind: 'peng', tiles: hand('9p', '9p', '9p') }] },
    }),
  );
  listen();
  await play({ t: 'declareGangPromoted', seat: 2, tile: t('9p', 3) });
  expect(urgent).toEqual([
    expect.stringMatching(
      /^Cat declared promoted gang of 9 pin\. You can choose: Win \(\d+ faan\), Pass\./,
    ),
  ]);
  await play({ t: 'declareClaim', seat: 0, claim: { kind: 'pass' } });
  await play({ t: 'declareClaim', seat: 1, claim: { kind: 'pass' } });
  expect(useGame.getState().state!.melds[2][0]!.kind).toBe('gang-promoted');
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(urgent).toHaveLength(1);
  expect(said).toEqual([]);
});

test('the player hears about the win and the gangs they can declare', async () => {
  const triples = ['1m', '1m', '1m', '2p', '2p', '2p', '3s', '3s', '3s', 'E', 'E', 'E', '9p'];
  await hear(
    onTop(
      table({
        turn: 0,
        rules: { ...dealt.rules, faanMin: 0 },
        hands: { ...table({}).hands, 0: hand(...triples) },
      }),
      t('9p', 1),
    ),
  );
  listen();
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  await play({ t: 'draw', seat: 0 });
  expect(said.at(-1)).toMatch(
    /^You drew 9 pin\. You can choose: Declare win \(tsumo, \d+ faan\)\.$/,
  );
});

test('a gang names its tile, unless it is hidden from the player', async () => {
  const quad = (code: string): Meld => ({
    kind: 'gang-concealed',
    tiles: hand(code, code, code, code),
  });
  const before = table({ turn: 1, hasDrawn: true });
  await hear(before);
  listen();
  await hear({ ...before, melds: { ...before.melds, 1: [quad('Z')] } }, [
    { t: 'gangDeclared', seat: 1, kind: 'concealed' },
  ]);
  const pung: GameState = {
    ...before,
    melds: { ...before.melds, 2: [{ kind: 'peng', tiles: hand('F', 'F', 'F') }] },
  };
  await hear(pung);
  await hear(
    {
      ...pung,
      melds: { ...pung.melds, 2: [{ kind: 'gang-promoted', tiles: hand('F', 'F', 'F', 'F') }] },
    },
    [{ t: 'gangDeclared', seat: 2, kind: 'promoted' }],
  );
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(said).toEqual([
    'Ben declared concealed gang. Cat declared promoted gang of Green dragon.',
  ]);
});

test.each([
  [true, ['Dan discarded 5 pin. Ben wins. 3 faan. Discarded by Dan.']],
  [false, ['Dan discarded 5 pin.']],
])('the result is read when nothing else does (%s)', async (withResult, expected) => {
  await hear(table({ turn: 3, hasDrawn: true }));
  listen(withResult);
  const result = { from: 3, tile: t('5p'), selfDraw: false, faan: 3, breakdown: [] } as const;
  await hear(
    table({ phase: 'resolved', lastResult: { kind: 'win', winner: 1, ...result, breakdown: [] } }),
    [
      { t: 'discarded', seat: 3, tile: t('5p') },
      { t: 'claimsResolved', result: { kind: 'win', seat: 1, claim: { kind: 'hu' } } },
      { t: 'won', seat: 1, ...result, breakdown: [] },
    ],
  );
  expect(said).toEqual(expected);
});

test('it speaks the chosen language', async () => {
  useGame.getState().setSettings({ locale: 'zh-HK', terminology: 'cantonese' });
  await hear(
    table({ turn: 3, hasDrawn: true, hands: { ...table({}).hands, 3: hand(...DULL, '5p') } }),
  );
  listen();
  await play({ t: 'discard', seat: 3, tile: t('5p') });
  expect(said).toEqual(['Dan打出五筒。 輪到你 · 摸牌。']);
});

test('a new hand starts with the wind and the dealer', async () => {
  await hear(emptyState());
  listen();
  const { state, events } = reduce(emptyState(), { t: 'startHand', seed: 42 });
  await hear(state, events);
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(said).toEqual(['Hand started. East round. Cat opens.']);
});
