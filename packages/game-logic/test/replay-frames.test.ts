import { describe, expect, it } from 'vitest';
import {
  type Action,
  type Claim,
  type Copy,
  DEFAULT_RULES,
  type GameState,
  type ReplayFrameLike,
  type Seat,
  type Tile,
  analyzeHandTrajectory,
  analyzeMatchFrames,
  buildPlayerReportCard,
  compareSeatAccuracy,
  emptyState,
  extractMatchHighlights,
  faceKey,
  parseHandNotation,
  reduce,
  soloRulesFrom,
} from '../src/index.js';

/** Parses notation, handing out each copy of a face once across the whole table. */
function tileBox(): (notation: string) => Tile[] {
  const dealt = new Map<number, number>();
  return (notation) => {
    const parsed = parseHandNotation(notation);
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.concealed.map((tile) => {
      const copy = dealt.get(faceKey(tile)) ?? 0;
      if (copy > 3) throw new Error(`five copies dealt in ${notation}`);
      dealt.set(faceKey(tile), copy + 1);
      return { ...tile, copy: copy as Copy };
    });
  };
}

function tableState(turn: Seat, overrides: Partial<GameState>): GameState {
  return {
    ...emptyState(soloRulesFrom(DEFAULT_RULES)),
    phase: 'turn',
    turn,
    hasDrawn: true,
    drewThisTurn: true,
    ...overrides,
  };
}

/** Plays `actions` through the real reducer, recording one frame per action. */
function record(start: GameState, actions: readonly Action[]): ReplayFrameLike[] {
  const frames: ReplayFrameLike[] = [
    { seq: 0, state: start, events: [{ t: 'handStarted', seed: start.seed }] },
  ];
  for (const action of actions) {
    const { state, events } = reduce(frames.at(-1)!.state, action, 1_700_000_000_000);
    frames.push({ seq: frames.length, state, events });
  }
  return frames;
}

const claim = (seat: Seat, claimed: Claim): Action => ({
  t: 'declareClaim',
  seat,
  claim: claimed,
});

function claimKinds(frames: readonly ReplayFrameLike[], seat: Seat): string[] {
  return analyzeHandTrajectory(frames, seat, { includeClaims: true }).claimDecisions.map(
    (d) => d.analysis.actualClaim.kind,
  );
}

/** Seat 3 passes a chow, seat 1 pungs that tile, then discards the 3s seat 3 wins on. */
function calledTileThenWin(): ReplayFrameLike[] {
  const deal = tileBox();
  const hands = {
    3: deal('123m456p789s45s88p'),
    1: deal('77p3s99m19p1sEESWN'),
    2: deal('7p147m22p99sESWNZF'),
    0: deal('147m14p1sSWNZFBB'),
  };
  const discard = hands[2].find((t) => t.kind === 'suit' && t.suit === 'pin' && t.rank === 7)!;
  const winning = hands[1].find((t) => t.kind === 'suit' && t.suit === 'sou' && t.rank === 3)!;
  const start = tableState(2, { hands, wall: deal('5566m'), deadWall: deal('55s') });
  return record(start, [
    { t: 'discard', seat: 2, tile: discard },
    claim(3, { kind: 'pass' }),
    claim(1, { kind: 'peng' }),
    { t: 'discard', seat: 1, tile: winning },
    claim(3, { kind: 'hu' }),
  ]);
}

/** Seat 1 passes a pung of 8p, then robs seat 3's promoted kong of 3s. */
function passThenRobbedKong(): ReplayFrameLike[] {
  const deal = tileBox();
  const hands = {
    1: deal('123m456p789s45s88p'),
    3: deal('147m99pEESW'),
    2: deal('8p147m22p9sESWNZF'),
    0: deal('147m14p1sSWNZFBB'),
  };
  const peng = deal('333s');
  const [fourth] = deal('3s') as [Tile];
  const discard = hands[2].find((t) => t.kind === 'suit' && t.suit === 'pin' && t.rank === 8)!;
  const start = tableState(2, {
    hands,
    melds: { 0: [], 1: [], 2: [], 3: [{ kind: 'peng', tiles: peng, from: 0 }] },
    wall: [...deal('5566m'), fourth],
    deadWall: deal('55s'),
  });
  return record(start, [
    { t: 'discard', seat: 2, tile: discard },
    claim(1, { kind: 'pass' }),
    { t: 'draw', seat: 3 },
    { t: 'declareGangPromoted', seat: 3, tile: fourth },
    claim(1, { kind: 'hu' }),
  ]);
}

/** Seat 0 discards the 6p that both seat 1 and seat 2 are waiting on. */
function doubleWait(answers: readonly Action[]): ReplayFrameLike[] {
  const deal = tileBox();
  const hands = {
    1: deal('123m789s789m45p11s'),
    2: deal('123p456s456m45p99s'),
    0: deal('6p147m2p2sEESWNZF'),
    3: deal('258m2p2sSWNZFBBE'),
  };
  const discard = hands[0].find((t) => t.kind === 'suit' && t.suit === 'pin' && t.rank === 6)!;
  const start = tableState(0, { hands, wall: deal('9999p'), deadWall: deal('88p') });
  return record(start, [{ t: 'discard', seat: 0, tile: discard }, ...answers]);
}

/** Seat 0, waiting on 3s and 6s, lets seat 3's `discard` go. */
function letGo(discard: '4m' | '6s'): ReplayFrameLike[] {
  const deal = tileBox();
  const [tile] = deal(discard) as [Tile];
  const hands = {
    0: deal('123m456p789s45s88p'),
    1: deal('147m147p147sESWN'),
    2: deal('147m147p147sESWN'),
    3: [tile, ...deal('2589m258p258sZFB')],
  };
  const start = tableState(3, { hands, wall: deal('9999p'), deadWall: deal('33m') });
  return record(start, [{ t: 'discard', seat: 3, tile }, claim(0, { kind: 'pass' })]);
}

describe('claim windows across a recording', () => {
  it('grades a window that follows a called tile', () => {
    const frames = calledTileThenWin();
    expect(frames.at(-1)!.state.lastResult).toMatchObject({ kind: 'win', winner: 3 });
    expect(claimKinds(frames, 3)).toEqual(['pass', 'hu']);
    expect(compareSeatAccuracy(frames, { includeClaims: true })[3]!.decisions).toBe(2);
    expect(buildPlayerReportCard(frames, 3).pillars.claims.totalWindows).toBe(2);
  });

  it('grades a robbed kong after an ordinary window', () => {
    const frames = passThenRobbedKong();
    expect(frames.at(-1)!.state.lastResult).toMatchObject({ kind: 'win', winner: 1, from: 3 });
    expect(claimKinds(frames, 1)).toEqual(['pass', 'hu']);
    expect(buildPlayerReportCard(frames, 1).pillars.claims.totalWindows).toBe(2);
  });

  it('counts the same decisions for a whole match as hand by hand', () => {
    const hand = calledTileThenWin();
    const match = [...hand, ...hand].map((frame, seq) => ({ ...frame, seq }));
    const byHand = analyzeMatchFrames(match, 3);
    expect(byHand.hands.map((h) => h.decisions)).toEqual([2, 2]);
    expect(claimKinds(match, 3)).toHaveLength(byHand.totalDecisions);
    expect(compareSeatAccuracy(match, { includeClaims: true })[3]!.decisions).toBe(
      byHand.totalDecisions,
    );
  });
});

describe('the turning point of a match', () => {
  it('is a win passed up, however many claims were passed before it', () => {
    const hands = [...new Array(8).fill('4m'), '6s'].map(letGo);
    const match = hands.flat().map((frame, seq) => ({ ...frame, seq }));
    expect(claimKinds(match, 0)).toEqual(new Array(9).fill('pass'));
    const turningPoint = extractMatchHighlights(match, { povSeat: 0 }).find(
      (h) => h.kind === 'turning-point',
    );
    expect(turningPoint).toMatchObject({ handNumber: 9, frameIndex: match.length - 1 });
    expect(turningPoint!.detail).toContain('Missed winning claim on 6s');
  });
});

describe('claims that lost on priority', () => {
  it('does not call a win outranked by a closer seat a missed win', () => {
    const frames = doubleWait([claim(1, { kind: 'hu' }), claim(2, { kind: 'hu' })]);
    expect(frames.at(-1)!.state.lastResult).toMatchObject({ kind: 'win', winner: 1 });
    expect(claimKinds(frames, 1)).toEqual(['hu']);
    expect(claimKinds(frames, 2)).toEqual([]);
    expect(compareSeatAccuracy(frames, { includeClaims: true })[2]!.blunders).toBe(0);
    expect(buildPlayerReportCard(frames, 2).pillars.claims.missedWinCount).toBe(0);
    const highlights = extractMatchHighlights(frames, { povSeat: 2 });
    expect(highlights.some((h) => h.kind === 'turning-point')).toBe(false);
  });

  it('uses the submitted claim when the recording shows it', () => {
    const frames = doubleWait([claim(2, { kind: 'hu' }), claim(1, { kind: 'hu' })]);
    expect(claimKinds(frames, 2)).toEqual(['hu']);
    expect(claimKinds(frames, 1)).toEqual(['hu']);
  });

  it('still reports a win passed up when claiming it would have taken the tile', () => {
    const frames = doubleWait([claim(2, { kind: 'hu' }), claim(1, { kind: 'pass' })]);
    expect(frames.at(-1)!.state.lastResult).toMatchObject({ kind: 'win', winner: 2 });
    expect(claimKinds(frames, 1)).toEqual(['pass']);
    expect(buildPlayerReportCard(frames, 1).pillars.claims.missedWinCount).toBe(1);
  });

  it('skips a chow that may have lost to a pung', () => {
    const deal = tileBox();
    const hands = {
      1: deal('56p147m147sESWNZ'),
      2: deal('77p147m147sESWNZ'),
      0: deal('7p258m258s99mESWNZ'),
      3: deal('369m369s123pFFBB'),
    };
    const discard = hands[0].find((t) => t.kind === 'suit' && t.suit === 'pin' && t.rank === 7)!;
    const start = tableState(0, { hands, wall: deal('9999p'), deadWall: deal('88p') });
    const chow = hands[1].filter((t) => t.kind === 'suit' && t.suit === 'pin') as [Tile, Tile];
    const frames = record(start, [
      { t: 'discard', seat: 0, tile: discard },
      claim(2, { kind: 'peng' }),
      claim(1, { kind: 'chi', with: chow }),
    ]);
    expect(frames.at(-1)!.state.melds[2]).toHaveLength(1);
    expect(claimKinds(frames, 1)).toEqual([]);
    expect(claimKinds(frames, 2)).toEqual(['peng']);
  });
});
