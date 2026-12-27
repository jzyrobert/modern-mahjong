import { describe, expect, it, vi } from 'vitest';
import * as heuristicModule from '../src/heuristic.js';
import {
  DEFAULT_RULES,
  DRILL_CATEGORIES,
  type DrillCategory,
  type Event,
  type GameState,
  type Meld,
  type ReplayFrameLike,
  SEATS,
  type Seat,
  type Tile,
  analyzeMatchFrames,
  buildPlayerReportCard,
  canScoredHu,
  chiOptions,
  createReplayAnalysisContext,
  emptyState,
  faceKey,
  getRulePreset,
  legalClaimsFor,
  rankDiscards,
  reduce,
  removeFirstFace,
  scoredTsumoFaan,
  shanten,
  soloRulesFrom,
  specialShapeOptionsFromRules,
  startNextHand,
} from '../src/index.js';
import * as replayFramesModule from '../src/replay-frames.js';
import { countHandEvaluations } from './count-hand-evaluations.js';

const s = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

const h = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0): Tile => ({
  kind: 'honor',
  honor,
  copy,
});

const VALID_DRILL_IDS = new Set<DrillCategory>(DRILL_CATEGORIES.map((c) => c.id));
const VALID_GRADES = new Set(['S', 'A', 'B', 'C', 'D']);

function recordMultiHandReplay(opts: {
  rules: GameState['rules'];
  baseSeed: number;
  handCount: number;
  seat0Strategy?: 'optimal' | 'suboptimal';
}): ReplayFrameLike[] {
  const frames: ReplayFrameLike[] = [];
  let seq = 0;
  let state = emptyState(opts.rules);
  frames.push({ seq: seq++, state, events: [] });

  const push = (res: { state: GameState; events: Event[] }) => {
    state = res.state;
    frames.push({ seq: seq++, state, events: res.events });
  };

  push(reduce(state, { t: 'startHand', seed: opts.baseSeed, dealer: 0 }, 1_700_000_000_000));

  for (let handIdx = 0; handIdx < opts.handCount; handIdx++) {
    let steps = 0;
    while (state.phase !== 'resolved' && steps < 420) {
      steps++;
      const nowMs = 1_700_000_000_000 + handIdx * 150_000 + steps * 100;
      if (state.phase === 'turn') {
        const seat = state.turn;
        if (!state.hasDrawn) {
          push(reduce(state, { t: 'draw', seat }, nowMs));
          continue;
        }
        if (state.drewThisTurn && scoredTsumoFaan(state, seat) !== null) {
          push(reduce(state, { t: 'declareWin', seat, selfDraw: true }, nowMs));
          continue;
        }
        if (state.deadWall.length > 0 && state.drewThisTurn) {
          const counts = new Uint8Array(34);
          let gangTile: Tile | null = null;
          for (const t of state.hands[seat]) {
            const k = faceKey(t);
            counts[k]!++;
            if (counts[k] === 4) {
              gangTile = t;
              break;
            }
          }
          if (gangTile) {
            push(reduce(state, { t: 'declareGangConcealed', seat, tile: gangTile }, nowMs));
            continue;
          }
        }
        const special = specialShapeOptionsFromRules(state.rules);
        const ranked = rankDiscards({
          hand: state.hands[seat],
          exposedMelds: state.melds[seat].length,
          ...special,
          yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
        });
        const chosen =
          seat === 0 && opts.seat0Strategy === 'suboptimal'
            ? ranked[ranked.length - 1]!.tile
            : ranked[0]!.tile;
        push(reduce(state, { t: 'discard', seat, tile: chosen }, nowMs));
      } else if (state.phase === 'awaitingClaims' && state.pendingClaims && state.lastDiscard) {
        let acted = false;
        for (const seat of SEATS) {
          if (state.phase !== 'awaitingClaims' || !state.pendingClaims || !state.lastDiscard) break;
          if (seat === state.lastDiscard.from) continue;
          if (state.pendingClaims.submitted[seat] !== undefined) continue;
          const tile = state.lastDiscard.tile;
          const legal = legalClaimsFor(state, seat);
          const special = specialShapeOptionsFromRules(state.rules);
          const curSh = shanten({
            hand: state.hands[seat],
            exposedMelds: state.melds[seat].length,
            ...special,
          });
          let claim:
            | { kind: 'pass' | 'peng' | 'gang' | 'hu' }
            | { kind: 'chi'; with: [Tile, Tile] } = { kind: 'pass' };
          if (canScoredHu(state, seat, tile)) {
            claim = { kind: 'hu' };
          } else if (legal.includes('peng')) {
            const after = removeFirstFace(removeFirstFace(state.hands[seat], tile), tile);
            const nextSh = shanten({
              hand: after,
              exposedMelds: state.melds[seat].length + 1,
              ...special,
            });
            if (nextSh < curSh) claim = { kind: 'peng' };
          } else if (legal.includes('chi')) {
            for (const pair of chiOptions(state.hands[seat], tile)) {
              const after = removeFirstFace(removeFirstFace(state.hands[seat], pair[0]), pair[1]);
              const nextSh = shanten({
                hand: after,
                exposedMelds: state.melds[seat].length + 1,
                ...special,
              });
              if (nextSh < curSh) {
                claim = { kind: 'chi', with: pair };
                break;
              }
            }
          }
          push(reduce(state, { t: 'declareClaim', seat, claim }, nowMs));
          acted = true;
        }
        if (!acted && state.phase === 'awaitingClaims') {
          push(reduce(state, { t: 'resolveClaims', nowMs: nowMs + 20_000 }, nowMs + 20_000));
        }
      }
    }

    if (handIdx + 1 < opts.handCount && state.phase === 'resolved') {
      const nextNow = 1_700_000_000_000 + (handIdx + 1) * 150_000;
      push(startNextHand(state, opts.baseSeed + handIdx + 1, nextNow));
    }
  }

  return frames;
}

const CASUAL_RULES = soloRulesFrom({ ...DEFAULT_RULES, ...getRulePreset('casual').rules });
const CLASSIC_3FAAN_RULES = soloRulesFrom({
  ...DEFAULT_RULES,
  ...getRulePreset('classic-3faan').rules,
});

function makeTurnState(overrides: Partial<GameState>): GameState {
  const base = emptyState(CASUAL_RULES);
  return {
    ...base,
    phase: 'turn',
    dealer: 0,
    prevailingWind: 'E',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    wall: Array.from({ length: 16 }, (_, i) => s('sou', ((i % 9) + 1) as 1, (i % 4) as 0)),
    deadWall: [h('N', 3), h('W', 3)],
    ...overrides,
  };
}

function applyDiscardTransition(
  prevState: GameState,
  seat: Seat,
  tile: Tile,
  startSeq = 0,
): ReplayFrameLike[] {
  const nextHand = removeFirstFace(prevState.hands[seat], tile);
  const nextState: GameState = {
    ...prevState,
    phase: 'awaitingClaims',
    hasDrawn: false,
    drewThisTurn: false,
    hands: { ...prevState.hands, [seat]: nextHand },
    discards: { ...prevState.discards, [seat]: [...prevState.discards[seat], tile] },
    discardOrder: [...prevState.discardOrder, { tile, from: seat }],
    lastDiscard: { tile, from: seat },
  };
  return [
    { seq: startSeq, state: prevState, events: [] },
    { seq: startSeq + 1, state: nextState, events: [{ t: 'discarded', seat, tile }] },
  ];
}

describe('buildPlayerReportCard', () => {
  it('produces a complete, deterministic 4-pillar report card on a real 4-hand East match', () => {
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 42,
      handCount: 4,
      seat0Strategy: 'optimal',
    });

    const card = buildPlayerReportCard(frames, 0);
    const repeat = buildPlayerReportCard(frames, 0);

    expect(card).toEqual(repeat);
    expect(card.seat).toBe(0);
    expect(card.handsPlayed).toBe(4);
    expect(VALID_GRADES.has(card.overallGrade)).toBe(true);
    expect(card.overallScore).toBeGreaterThanOrEqual(0);
    expect(card.overallScore).toBeLessThanOrEqual(100);
    expect(card.totalDecisions).toBe(
      card.pillars.efficiency.totalDiscards + card.pillars.claims.totalWindows,
    );
    expect(card.pillars.efficiency.totalDiscards).toBeGreaterThan(10);
    expect(card.pillars.efficiency.accuracyPct).toBeGreaterThanOrEqual(75);
    expect(VALID_DRILL_IDS.has(card.recommendedDrill)).toBe(true);
    expect(card.recommendedDrillReason.length).toBeGreaterThan(10);
    expect(card.strengthPillars).toHaveLength(card.strengths.length);
    expect(card.focusPillars).toHaveLength(card.focusAreas.length);

    for (const pillar of Object.values(card.pillars)) {
      expect(VALID_GRADES.has(pillar.grade)).toBe(true);
      expect(pillar.score).toBeGreaterThanOrEqual(0);
      expect(pillar.score).toBeLessThanOrEqual(100);
    }
  });

  it('looks at each decision of a match once', () => {
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 42,
      handCount: 4,
      seat0Strategy: 'optimal',
    });
    const { result: card, evaluations } = countHandEvaluations(() =>
      buildPlayerReportCard(frames, 0),
    );
    // One decision takes about 120, so doing the work twice is over the limit.
    expect(evaluations / card.totalDecisions).toBeLessThan(200);
  });

  it('scores optimal play strictly higher than suboptimal play on the same multi-hand seed', () => {
    const rules = CASUAL_RULES;
    const strongFrames = recordMultiHandReplay({
      rules,
      baseSeed: 77,
      handCount: 3,
      seat0Strategy: 'optimal',
    });
    const weakFrames = recordMultiHandReplay({
      rules,
      baseSeed: 77,
      handCount: 3,
      seat0Strategy: 'suboptimal',
    });

    const strongCard = buildPlayerReportCard(strongFrames, 0);
    const weakCard = buildPlayerReportCard(weakFrames, 0);

    expect(strongCard.pillars.efficiency.score).toBeGreaterThan(weakCard.pillars.efficiency.score);
    expect(strongCard.pillars.efficiency.blunderCount).toBeLessThan(
      weakCard.pillars.efficiency.blunderCount,
    );
    expect(strongCard.overallScore).toBeGreaterThan(weakCard.overallScore);
  });

  it('distinguishes clean defensive folding from reckless pushing under exposed flush threat', () => {
    // Opponent seat 1 shows 3 exposed `man` melds + late wall => critical flush threat.
    // Genbutsu safe tile `9p` is already in seat 1's discard pile; live `5m` is high danger.
    const oppMelds: Meld[] = [
      { kind: 'chi', tiles: [s('man', 1, 0), s('man', 2, 0), s('man', 3, 0)], from: 0 },
      { kind: 'chi', tiles: [s('man', 7, 0), s('man', 8, 0), s('man', 9, 0)], from: 0 },
      { kind: 'peng', tiles: [s('man', 9, 1), s('man', 9, 2), s('man', 9, 3)], from: 2 },
    ];
    const seat0Hand: Tile[] = [
      s('pin', 9, 1), // 100% safe genbutsu against seat 1
      s('man', 4, 0),
      s('man', 5, 0), // live flush middle tile (high danger)
      s('man', 6, 0),
      s('pin', 3, 0),
      s('pin', 5, 0),
      s('pin', 7, 0),
      s('sou', 1, 0),
      s('sou', 4, 0),
      s('sou', 6, 0),
      s('sou', 9, 0),
      h('E', 0),
      h('S', 0),
      h('W', 0),
    ];

    const baseState = makeTurnState({
      hands: { 0: seat0Hand, 1: [], 2: [], 3: [] },
      melds: { 0: [], 1: oppMelds, 2: [], 3: [] },
      discards: {
        0: [s('sou', 2, 0), s('sou', 8, 0)],
        1: [s('pin', 9, 0), s('sou', 3, 0), s('pin', 1, 0), s('sou', 7, 0)],
        2: [s('pin', 9, 2), s('sou', 5, 0)],
        3: [s('pin', 9, 3), s('sou', 2, 1)],
      },
      discardOrder: [
        { tile: s('pin', 9, 0), from: 1 },
        { tile: s('sou', 3, 0), from: 1 },
        { tile: s('pin', 1, 0), from: 1 },
        { tile: s('sou', 7, 0), from: 1 },
      ],
      wall: Array.from({ length: 12 }, (_, i) => s('sou', ((i % 9) + 1) as 1, 2)),
    });

    // Clean defender throws safe genbutsu 9p.
    const cleanFrames = applyDiscardTransition(baseState, 0, s('pin', 9, 1));
    const cleanCard = buildPlayerReportCard(cleanFrames, 0);

    // Reckless pusher throws live flush middle 5m and deals into seat 1's ron.
    const recklessBase = applyDiscardTransition(baseState, 0, s('man', 5, 0));
    const resolvedState: GameState = {
      ...recklessBase[1]!.state,
      phase: 'resolved',
      lastResult: {
        kind: 'win',
        winner: 1,
        from: 0,
        tile: s('man', 5, 0),
        selfDraw: false,
        faan: 7,
        breakdown: [{ name: '清一色', english: 'full flush', faan: 7, tiles: [] }],
      },
    };
    const recklessFrames: ReplayFrameLike[] = [
      ...recklessBase,
      {
        seq: 2,
        state: resolvedState,
        events: [
          {
            t: 'won',
            seat: 1,
            from: 0,
            tile: s('man', 5, 0),
            selfDraw: false,
            faan: 7,
            breakdown: [{ name: '清一色', english: 'full flush', faan: 7, tiles: [] }],
          },
        ],
      },
    ];
    const recklessCard = buildPlayerReportCard(recklessFrames, 0);

    expect(cleanCard.pillars.defense.threatenedDiscards).toBe(1);
    expect(cleanCard.pillars.defense.safeDiscardsUnderThreat).toBe(1);
    expect(cleanCard.pillars.defense.safeDiscardRatePct).toBe(100);
    expect(cleanCard.pillars.defense.highDangerDiscardsMade).toBe(0);
    expect(cleanCard.pillars.defense.highDangerDiscardsAvoided).toBe(1);
    expect(cleanCard.pillars.defense.dealInCount).toBe(0);
    expect(cleanCard.pillars.defense.grade).toBe('S');

    expect(recklessCard.pillars.defense.threatenedDiscards).toBe(1);
    expect(recklessCard.pillars.defense.safeDiscardsUnderThreat).toBe(0);
    expect(recklessCard.pillars.defense.highDangerDiscardsMade).toBe(1);
    expect(recklessCard.pillars.defense.dealInCount).toBe(1);
    expect(recklessCard.pillars.defense.score).toBeLessThan(cleanCard.pillars.defense.score);
    expect(recklessCard.pillars.defense.grade).toBe('D');
    expect(recklessCard.recommendedDrill).toBe('defense-folding');
    expect(recklessCard.recommendedDrillCause).toEqual({
      kind: 'lowest-pillar',
      pillar: 'defense',
    });
    expect(recklessCard.focusPillars).toContain('defense');
  });

  it('tracks claim discipline (missed wins & over-calls) and recommends yakuhai-timing', () => {
    const rules = CLASSIC_3FAAN_RULES;
    // Seat 0 holds a 13-tile hand under faanMin: 3 where left neighbor (seat 3) discards 4p.
    // Calling chi on 2p+3p opens into a low-faan hand -> over-call.
    const hand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 4, 0),
      s('man', 5, 0),
      s('man', 7, 0),
      s('man', 8, 0),
      s('pin', 2, 0),
      s('pin', 3, 0),
      s('sou', 5, 0),
      s('sou', 6, 0),
      s('sou', 8, 0),
      h('W', 0),
      h('W', 1),
    ];
    const discard = s('pin', 4, 0);
    const awaitingState: GameState = {
      ...emptyState(rules),
      phase: 'awaitingClaims',
      dealer: 0,
      prevailingWind: 'E',
      turn: 3,
      hasDrawn: false,
      drewThisTurn: false,
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: [], 2: [], 3: [discard] },
      discardOrder: [{ tile: discard, from: 3 }],
      lastDiscard: { tile: discard, from: 3 },
      pendingClaims: {
        discard: { tile: discard, from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: [s('sou', 1, 3), s('pin', 9, 3)],
      deadWall: [h('N', 3)],
    };
    const afterOverCall: GameState = {
      ...awaitingState,
      pendingClaims: {
        ...awaitingState.pendingClaims!,
        submitted: { 0: { kind: 'chi', with: [s('pin', 2, 0), s('pin', 3, 0)] } },
      },
    };

    const card = buildPlayerReportCard(
      [
        { seq: 0, state: awaitingState, events: [] },
        { seq: 1, state: afterOverCall, events: [] },
      ],
      0,
    );

    expect(card.pillars.claims.totalWindows).toBe(1);
    expect(card.pillars.claims.overCallCount).toBe(1);
    expect(card.pillars.claims.score).toBeLessThan(70);
    expect(card.recommendedDrill).toBe('yakuhai-timing');

    // Also verify missed winning claim (`hu`) sets `missedWinCount` & `missedTenpaiCount`.
    const winReadyHand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('man', 4, 0),
      s('man', 5, 0),
      s('man', 6, 0),
      s('man', 7, 0),
      s('man', 8, 0),
      s('man', 9, 0),
      s('man', 4, 1),
      s('man', 5, 1),
      h('Z', 0),
      h('Z', 1),
    ];
    const winDiscard = s('man', 6, 1);
    const huWindow: GameState = {
      ...awaitingState,
      hands: { 0: winReadyHand, 1: [], 2: [], 3: [] },
      discards: { 0: [s('sou', 1, 0)], 1: [], 2: [], 3: [winDiscard] },
      discardOrder: [
        { tile: s('sou', 1, 0), from: 0 },
        { tile: winDiscard, from: 3 },
      ],
      lastDiscard: { tile: winDiscard, from: 3 },
      pendingClaims: {
        discard: { tile: winDiscard, from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
    };
    const passedHu: GameState = {
      ...huWindow,
      pendingClaims: {
        ...huWindow.pendingClaims!,
        submitted: { 0: { kind: 'pass' } },
      },
    };

    const missedWinCard = buildPlayerReportCard(
      [
        { seq: 0, state: huWindow, events: [] },
        { seq: 1, state: passedHu, events: [] },
      ],
      0,
    );
    expect(missedWinCard.pillars.claims.missedWinCount).toBe(1);
    expect(missedWinCard.pillars.claims.missedTenpaiCount).toBe(1);
    expect(missedWinCard.pillars.claims.grade).toBe('D');
    expect(missedWinCard.recommendedDrill).toBe('yakuhai-timing');
  });

  it('grades tenpai quality via gradeTenpaiHand and tracks wins & faan', () => {
    // 14-tile hand discarding 9s enters a wide 3-way man flush tenpai (23456m + 789m + 123m + ZZ -> waits 1/4/7m = elite).
    const hand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('man', 2, 1),
      s('man', 3, 1),
      s('man', 4, 0),
      s('man', 5, 0),
      s('man', 6, 0),
      s('man', 7, 0),
      s('man', 8, 0),
      s('man', 9, 0),
      h('Z', 0),
      h('Z', 1),
      s('sou', 9, 0),
    ];
    const prev = makeTurnState({
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      discards: { 0: [s('pin', 1, 0), s('pin', 9, 0)], 1: [], 2: [], 3: [] },
      discardOrder: [
        { tile: s('pin', 1, 0), from: 0 },
        { tile: s('pin', 9, 0), from: 0 },
      ],
      wall: Array.from({ length: 40 }, (_, i) => s('pin', ((i % 7) + 2) as 2, (i % 4) as 0)),
    });
    const frames = applyDiscardTransition(prev, 0, s('sou', 9, 0));
    const wonState: GameState = {
      ...frames[1]!.state,
      phase: 'resolved',
      lastResult: {
        kind: 'win',
        winner: 0,
        from: 0,
        tile: s('man', 4, 1),
        selfDraw: true,
        faan: 4,
        breakdown: [
          { name: '混一色', english: 'half flush', faan: 3, tiles: [] },
          { name: '自摸', english: 'self-draw', faan: 1, tiles: [] },
        ],
      },
    };
    frames.push({
      seq: 2,
      state: wonState,
      events: [
        {
          t: 'won',
          seat: 0,
          from: 0,
          tile: s('man', 4, 1),
          selfDraw: true,
          faan: 4,
          breakdown: [
            { name: '混一色', english: 'half flush', faan: 3, tiles: [] },
            { name: '自摸', english: 'self-draw', faan: 1, tiles: [] },
          ],
        },
      ],
    });

    const card = buildPlayerReportCard(frames, 0);
    expect(card.pillars.tenpai.handsReachedTenpai).toBe(1);
    expect(card.pillars.tenpai.gradedTenpaiEntries).toBe(1);
    expect(card.pillars.tenpai.avgTenpaiGrade).toBe('elite');
    expect(card.pillars.tenpai.tenpaiGradeCounts.elite).toBe(1);
    expect(card.pillars.tenpai.wins).toBe(1);
    expect(card.pillars.tenpai.tsumoWins).toBe(1);
    expect(card.pillars.tenpai.ronWins).toBe(0);
    expect(card.pillars.tenpai.avgFaan).toBe(4);
    expect(card.pillars.tenpai.maxFaan).toBe(4);
    expect(card.pillars.tenpai.grade).toBe('S');
    expect(card.overallGrade).toBe('S');
  });

  it('maps weakest dimensions to seven-pairs, flush-building, and wait-reading drills', () => {
    // 1. Breaking a pair in a 6-pair seven-pairs hand -> recommends 'seven-pairs'.
    const sevenPairsHand: Tile[] = [
      s('man', 1, 0),
      s('man', 1, 1),
      s('man', 5, 0),
      s('man', 5, 1),
      s('pin', 2, 0),
      s('pin', 2, 1),
      s('pin', 7, 0),
      s('pin', 7, 1),
      s('sou', 3, 0),
      s('sou', 3, 1),
      h('W', 0),
      h('W', 1),
      s('sou', 9, 0),
      h('N', 0),
    ];
    const spPrev = makeTurnState({
      hands: { 0: sevenPairsHand, 1: [], 2: [], 3: [] },
      wall: Array.from({ length: 45 }, (_, i) => s('sou', ((i % 7) + 2) as 2, 2)),
    });
    // Breaking pair 1m instead of discarding singleton 9s or N.
    const spCard = buildPlayerReportCard(applyDiscardTransition(spPrev, 0, s('man', 1, 0)), 0);
    expect(spCard.recommendedDrill).toBe('seven-pairs');
    expect(spCard.recommendedDrillCause).toEqual({ kind: 'broke-seven-pairs', discards: 1 });

    // 2. Breaking a strong flush under faanMin: 3 -> recommends 'flush-building'.
    const flushRules = CLASSIC_3FAAN_RULES;
    const flushHand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('man', 4, 0),
      s('man', 5, 0),
      s('man', 6, 0),
      s('man', 7, 0),
      s('man', 8, 0),
      s('man', 9, 0),
      s('man', 4, 1),
      s('man', 5, 1),
      h('Z', 0),
      h('Z', 1),
      s('pin', 5, 0), // off-suit floater
    ];
    const flushPrev = makeTurnState({
      rules: flushRules,
      hands: { 0: flushHand, 1: [], 2: [], 3: [] },
      wall: Array.from({ length: 45 }, (_, i) => s('sou', ((i % 7) + 2) as 2, 2)),
    });
    // Discarding 4m instead of off-suit 5p breaks the half-flush tenpai.
    const flushCard = buildPlayerReportCard(
      applyDiscardTransition(flushPrev, 0, s('man', 4, 1)),
      0,
    );
    expect(flushCard.pillars.efficiency.flushBreakCount).toBeGreaterThanOrEqual(1);
    expect(flushCard.recommendedDrill).toBe('flush-building');

    // 3. Plain standard-hand efficiency blunder (breaking ryanmen instead of floater) -> 'wait-reading'.
    const plainHand: Tile[] = [
      s('man', 2, 0),
      s('man', 3, 0),
      s('man', 4, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 3, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('pin', 7, 0),
      s('pin', 8, 0),
      s('man', 8, 0),
      s('man', 8, 1),
      s('sou', 1, 0), // obvious floater
    ];
    const plainPrev = makeTurnState({
      hands: { 0: plainHand, 1: [], 2: [], 3: [] },
      wall: Array.from({ length: 45 }, (_, i) => s('sou', ((i % 7) + 2) as 2, 2)),
    });
    // Discarding 7p breaks tenpai instead of pitching floater 1s.
    const plainCard = buildPlayerReportCard(
      applyDiscardTransition(plainPrev, 0, s('pin', 7, 0)),
      0,
    );
    expect(plainCard.recommendedDrill).toBe('wait-reading');
  });

  it('handles empty, waiting-only, and minimal frame streams gracefully', () => {
    const emptyCard = buildPlayerReportCard([], 0);
    expect(emptyCard.handsPlayed).toBe(0);
    expect(emptyCard.totalDecisions).toBe(0);
    expect(emptyCard.overallGrade).toBe('B');
    expect(emptyCard.pillars.tenpai.avgTenpaiGrade).toBeNull();
    expect(emptyCard.strengths).toEqual([]);
    expect(emptyCard.focusAreas.length).toBeGreaterThan(0);
    expect(emptyCard.focusPillars).toEqual([]);
    expect(emptyCard.recommendedDrillCause).toEqual({ kind: 'nothing-played' });
    expect(VALID_DRILL_IDS.has(emptyCard.recommendedDrill)).toBe(true);

    const waitingOnly = buildPlayerReportCard(
      [{ seq: 0, state: emptyState(soloRulesFrom()), events: [] }],
      2,
    );
    expect(waitingOnly.seat).toBe(2);
    expect(waitingOnly.handsPlayed).toBe(0);
    expect(waitingOnly.totalDecisions).toBe(0);
    expect(waitingOnly.overallGrade).toBe('B');
  });

  it('is strictly fog-of-war invariant to opponent hands, hidden wall, deadWall, and opponent concealed gangs', () => {
    const baseFrames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 109,
      handCount: 3,
      seat0Strategy: 'optimal',
    });

    // Inject an opponent concealed gang onto one active frame so concealed-gang privacy is exercised too.
    const withOppConcealedGang = baseFrames.map((f, idx) => {
      if (idx === Math.floor(baseFrames.length / 2) && f.state.phase !== 'waiting') {
        const fakeConcealed: Meld = {
          kind: 'gang-concealed',
          tiles: [h('Z', 0), h('Z', 1), h('Z', 2), h('Z', 3)],
        };
        return {
          ...f,
          state: {
            ...f.state,
            melds: {
              ...f.state.melds,
              2: [...f.state.melds[2], fakeConcealed],
            },
          },
        };
      }
      return f;
    });

    // Mutate all hidden information for seat 0 while preserving public lengths and seat 0's own hand.
    const scrambledFrames: ReplayFrameLike[] = withOppConcealedGang.map((f) => {
      const st = f.state;
      const scrambledWall = st.wall.map((_, i) => s('man', ((i % 9) + 1) as 1, (i % 4) as 0));
      const scrambledDead = st.deadWall.map((_, i) => h('B', (i % 4) as 0));
      const scrambledHands: Record<Seat, Tile[]> = {
        0: st.hands[0],
        1: st.hands[1].map((_, i) => s('pin', ((i % 9) + 1) as 1, (i % 4) as 0)),
        2: st.hands[2].map((_, i) => s('sou', ((i % 9) + 1) as 1, (i % 4) as 0)),
        3: st.hands[3].map((_, i) => h('F', (i % 4) as 0)),
      };
      const scrambledMelds: Record<Seat, Meld[]> = {
        0: st.melds[0],
        1: st.melds[1].map((m) =>
          m.kind === 'gang-concealed'
            ? { kind: 'gang-concealed', tiles: [h('E', 0), h('E', 1), h('E', 2), h('E', 3)] }
            : m,
        ),
        2: st.melds[2].map((m) =>
          m.kind === 'gang-concealed'
            ? { kind: 'gang-concealed', tiles: [h('S', 0), h('S', 1), h('S', 2), h('S', 3)] }
            : m,
        ),
        3: st.melds[3].map((m) =>
          m.kind === 'gang-concealed'
            ? { kind: 'gang-concealed', tiles: [h('W', 0), h('W', 1), h('W', 2), h('W', 3)] }
            : m,
        ),
      };
      return {
        ...f,
        state: {
          ...st,
          wall: scrambledWall,
          deadWall: scrambledDead,
          hands: scrambledHands,
          melds: scrambledMelds,
        },
      };
    });

    const original = buildPlayerReportCard(withOppConcealedGang, 0);
    const scrambled = buildPlayerReportCard(scrambledFrames, 0);

    expect(scrambled).toEqual(original);
  });

  it('respects maxInsights and elevatedThreatPctThreshold options', () => {
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 42,
      handCount: 3,
      seat0Strategy: 'optimal',
    });

    const capped = buildPlayerReportCard(frames, 0, { maxInsights: 1 });
    expect(capped.strengths.length).toBeLessThanOrEqual(1);
    expect(capped.focusAreas.length).toBeLessThanOrEqual(1);

    const lowThreshold = buildPlayerReportCard(frames, 0, { elevatedThreatPctThreshold: 10 });
    const highThreshold = buildPlayerReportCard(frames, 0, { elevatedThreatPctThreshold: 99 });
    expect(lowThreshold.pillars.defense.threatenedDiscards).toBeGreaterThanOrEqual(
      highThreshold.pillars.defense.threatenedDiscards,
    );
    expect(highThreshold.pillars.defense.threatenedDiscards).toBe(0);
  });

  it('reuses a shared ReplayAnalysisContext with zero re-grading and bit-for-bit parity across all 4 seats', () => {
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 128,
      handCount: 3,
      seat0Strategy: 'suboptimal',
    });

    const ctx = createReplayAnalysisContext(frames);
    for (const seat of SEATS) {
      analyzeMatchFrames(frames, seat, { context: ctx });
    }

    const rankSpy = vi.spyOn(heuristicModule, 'rankDiscards');
    const claimSpy = vi.spyOn(replayFramesModule, 'claimAnswerBetween');
    try {
      const sharedCards = SEATS.map((seat) =>
        buildPlayerReportCard(frames, seat, { context: ctx }),
      );
      expect(rankSpy.mock.calls.length).toBe(0);
      expect(claimSpy.mock.calls.length).toBe(0);

      for (const seat of SEATS) {
        expect(sharedCards[seat]).toEqual(buildPlayerReportCard(structuredClone(frames), seat));
      }
    } finally {
      rankSpy.mockRestore();
      claimSpy.mockRestore();
    }
  });

  it('grades tenpai reached via concealed and exposed gang declarations before replacement wins (槓上開花)', () => {
    // 1. Concealed gang on turn 1 into immediate replacement win (no post-kong discard).
    // Hand: 123m 456p 789s 5555s 8p -> concealed gang 5s -> tenpai waiting on 8p -> draws 8p -> tsumo!
    const concealedStart = makeTurnState({
      hands: {
        0: [
          s('man', 1, 0),
          s('man', 2, 0),
          s('man', 3, 0),
          s('pin', 4, 0),
          s('pin', 5, 0),
          s('pin', 6, 0),
          s('sou', 7, 0),
          s('sou', 8, 0),
          s('sou', 9, 0),
          s('sou', 5, 0),
          s('sou', 5, 1),
          s('sou', 5, 2),
          s('sou', 5, 3),
          s('pin', 8, 0),
        ],
        1: [],
        2: [],
        3: [],
      },
      deadWall: [s('pin', 8, 1), h('W', 3)],
    });
    const afterConcealed = reduce(concealedStart, {
      t: 'declareGangConcealed',
      seat: 0,
      tile: s('sou', 5, 0),
    });
    expect(afterConcealed.state.hasDrawn).toBe(true);
    expect(afterConcealed.events).toContainEqual({ t: 'gangDeclared', seat: 0, kind: 'concealed' });
    const afterConcealedWin = reduce(afterConcealed.state, {
      t: 'declareWin',
      seat: 0,
      selfDraw: true,
    });
    const concealedFrames: ReplayFrameLike[] = [
      { seq: 0, state: concealedStart, events: [{ t: 'handStarted', seed: 1 }] },
      { seq: 1, state: afterConcealed.state, events: afterConcealed.events },
      { seq: 2, state: afterConcealedWin.state, events: afterConcealedWin.events },
    ];
    const concealedCard = buildPlayerReportCard(concealedFrames, 0);
    expect(concealedCard.pillars.tenpai.handsReachedTenpai).toBe(1);
    expect(concealedCard.pillars.tenpai.gradedTenpaiEntries).toBe(1);
    expect(concealedCard.pillars.tenpai.avgTenpaiGrade).not.toBeNull();
    expect(concealedCard.pillars.tenpai.wins).toBe(1);
    expect(concealedCard.pillars.tenpai.tsumoWins).toBe(1);

    // 2. Exposed gang claim into immediate replacement win (verifies both exposed gangDeclared
    //    event parity and pre-replacement tenpai grading).
    const discardedFiveS = s('sou', 5, 3);
    const exposedAwaiting: GameState = {
      ...makeTurnState({
        phase: 'awaitingClaims',
        turn: 0,
        hasDrawn: false,
        drewThisTurn: false,
        hands: {
          0: [],
          1: [
            s('man', 1, 0),
            s('man', 2, 0),
            s('man', 3, 0),
            s('pin', 4, 0),
            s('pin', 5, 0),
            s('pin', 6, 0),
            s('sou', 7, 0),
            s('sou', 8, 0),
            s('sou', 9, 0),
            s('sou', 5, 0),
            s('sou', 5, 1),
            s('sou', 5, 2),
            s('pin', 8, 0),
          ],
          2: [],
          3: [],
        },
        discards: { 0: [discardedFiveS], 1: [], 2: [], 3: [] },
        discardOrder: [{ tile: discardedFiveS, from: 0 }],
        lastDiscard: { tile: discardedFiveS, from: 0 },
        pendingClaims: {
          discard: { tile: discardedFiveS, from: 0 },
          deadlineMs: 0,
          submitted: { 2: { kind: 'pass' }, 3: { kind: 'pass' } },
        },
        deadWall: [s('pin', 8, 1), h('W', 3)],
      }),
    };
    const afterExposed = reduce(exposedAwaiting, {
      t: 'declareClaim',
      seat: 1,
      claim: { kind: 'gang' },
    });
    expect(afterExposed.state.hasDrawn).toBe(true);
    expect(afterExposed.events).toContainEqual({ t: 'gangDeclared', seat: 1, kind: 'exposed' });
    const afterExposedWin = reduce(afterExposed.state, {
      t: 'declareWin',
      seat: 1,
      selfDraw: true,
    });
    const exposedFrames: ReplayFrameLike[] = [
      { seq: 0, state: exposedAwaiting, events: [{ t: 'handStarted', seed: 2 }] },
      { seq: 1, state: afterExposed.state, events: afterExposed.events },
      { seq: 2, state: afterExposedWin.state, events: afterExposedWin.events },
    ];
    const exposedCard = buildPlayerReportCard(exposedFrames, 1);
    expect(exposedCard.pillars.tenpai.handsReachedTenpai).toBe(1);
    expect(exposedCard.pillars.tenpai.gradedTenpaiEntries).toBe(1);
    expect(exposedCard.pillars.tenpai.wins).toBe(1);
    expect(exposedCard.pillars.tenpai.tsumoWins).toBe(1);

    // 3. Promoted kong from an already-tenpai hand deduplicates cleanly with the subsequent
    //    tsumogiri discard (graded once, not double-counted).
    const promotedPre = makeTurnState({
      hands: {
        0: [
          s('man', 1, 0),
          s('man', 2, 0),
          s('man', 3, 0),
          s('pin', 4, 0),
          s('pin', 5, 0),
          s('pin', 6, 0),
          s('sou', 7, 0),
          s('sou', 8, 0),
          s('sou', 9, 0),
          s('pin', 8, 0),
          s('sou', 5, 3),
        ],
        1: [],
        2: [],
        3: [],
      },
      melds: {
        0: [{ kind: 'peng', tiles: [s('sou', 5, 0), s('sou', 5, 1), s('sou', 5, 2)], from: 2 }],
        1: [],
        2: [],
        3: [],
      },
      deadWall: [h('N', 0), h('W', 3)],
    });
    const afterPromoted = reduce(promotedPre, {
      t: 'declareGangPromoted',
      seat: 0,
      tile: s('sou', 5, 3),
    });
    expect(afterPromoted.events).toContainEqual({ t: 'gangDeclared', seat: 0, kind: 'promoted' });
    const afterTsumogiri = reduce(afterPromoted.state, {
      t: 'discard',
      seat: 0,
      tile: h('N', 0),
    });
    const promotedFrames: ReplayFrameLike[] = [
      { seq: 0, state: promotedPre, events: [{ t: 'handStarted', seed: 3 }] },
      { seq: 1, state: afterPromoted.state, events: afterPromoted.events },
      { seq: 2, state: afterTsumogiri.state, events: afterTsumogiri.events },
    ];
    const promotedCard = buildPlayerReportCard(promotedFrames, 0);
    expect(promotedCard.pillars.tenpai.handsReachedTenpai).toBe(1);
    expect(promotedCard.pillars.tenpai.gradedTenpaiEntries).toBe(1);
  });
});
