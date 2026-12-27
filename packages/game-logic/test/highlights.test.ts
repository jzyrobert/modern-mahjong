import { describe, expect, it, vi } from 'vitest';
import * as heuristicModule from '../src/heuristic.js';
import {
  analyzeMatchFrames,
  canScoredHu,
  chiOptions,
  compareSeatAccuracy,
  createReplayAnalysisContext,
  DEFAULT_RULES,
  type Event,
  emptyState,
  extractMatchHighlights,
  faceKey,
  type GameState,
  getRulePreset,
  legalClaimsFor,
  type Meld,
  type ReplayFrameLike,
  rankDiscards,
  reduce,
  removeFirstFace,
  SEATS,
  type Seat,
  scoredTsumoFaan,
  shanten,
  soloRulesFrom,
  specialShapeOptionsFromRules,
  startNextHand,
  type Tile,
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

const CASUAL_RULES = soloRulesFrom({ ...DEFAULT_RULES, ...getRulePreset('casual').rules });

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

describe('extractMatchHighlights', () => {
  it('detects big-hand and clutch-win highlights with faan, patterns, and score swing', () => {
    const base = emptyState(CASUAL_RULES);
    const active: GameState = {
      ...base,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      scoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
      wall: [s('sou', 1, 3)],
      deadWall: [h('N', 3)],
    };

    // Hand 1: 7-faan 清一色 big hand.
    const bigWinState: GameState = {
      ...active,
      phase: 'resolved',
      scoreboard: { 0: 128, 1: -128, 2: 0, 3: 0 },
      lastResult: {
        kind: 'win',
        winner: 0,
        from: 1,
        tile: s('man', 5, 0),
        selfDraw: false,
        faan: 7,
        breakdown: [{ name: '清一色', english: 'full flush', faan: 7, tiles: [] }],
      },
    };

    // Hand 2: 搶槓 robbing-the-kong clutch win.
    const hand2Active: GameState = {
      ...active,
      seed: 2,
      scoreboard: { 0: 128, 1: -128, 2: 0, 3: 0 },
    };
    const clutchWinState: GameState = {
      ...hand2Active,
      phase: 'resolved',
      scoreboard: { 0: 128, 1: -128, 2: 16, 3: -16 },
      lastResult: {
        kind: 'win',
        winner: 2,
        from: 3,
        tile: s('pin', 5, 3),
        selfDraw: false,
        faan: 4,
        breakdown: [
          { name: '搶槓', english: 'robbing the kong', faan: 1, tiles: [] },
          { name: '混一色', english: 'half flush', faan: 3, tiles: [] },
        ],
      },
    };

    const frames: ReplayFrameLike[] = [
      { seq: 0, state: active, events: [{ t: 'handStarted', seed: 1 }] },
      {
        seq: 1,
        state: bigWinState,
        events: [
          {
            t: 'won',
            seat: 0,
            from: 1,
            tile: s('man', 5, 0),
            selfDraw: false,
            faan: 7,
            breakdown: [{ name: '清一色', english: 'full flush', faan: 7, tiles: [] }],
          },
        ],
      },
      { seq: 2, state: hand2Active, events: [{ t: 'handStarted', seed: 2 }] },
      {
        seq: 3,
        state: clutchWinState,
        events: [
          {
            t: 'won',
            seat: 2,
            from: 3,
            tile: s('pin', 5, 3),
            selfDraw: false,
            faan: 4,
            breakdown: [
              { name: '搶槓', english: 'robbing the kong', faan: 1, tiles: [] },
              { name: '混一色', english: 'half flush', faan: 3, tiles: [] },
            ],
          },
        ],
      },
    ];

    const highlights = extractMatchHighlights(frames);
    const bigHand = highlights.find((hl) => hl.kind === 'big-hand');
    const clutch = highlights.find((hl) => hl.kind === 'clutch-win');

    expect(bigHand).toBeDefined();
    expect(bigHand?.handNumber).toBe(1);
    expect(bigHand?.frameIndex).toBe(1);
    expect(bigHand?.seat).toBe(0);
    expect(bigHand?.faan).toBe(7);
    expect(bigHand?.detail).toContain('清一色');
    expect(bigHand?.detail).toContain('+128 pts');
    expect(bigHand?.facts).toEqual({
      kind: 'win',
      from: 1,
      selfDraw: false,
      tile: s('man', 5, 0),
      faan: 7,
      limit: false,
      topPatterns: [{ name: '清一色', english: 'full flush', faan: 7, tiles: [] }],
      scoreSwing: 128,
    });

    expect(clutch).toBeDefined();
    expect(clutch?.handNumber).toBe(2);
    expect(clutch?.frameIndex).toBe(3);
    expect(clutch?.seat).toBe(2);
    expect(clutch?.faan).toBe(4);
    expect(clutch?.headline).toContain('搶槓');
    expect(clutch?.detail).toContain('+16 pts');
    expect(clutch?.facts).toMatchObject({ kind: 'win', clutchPattern: '搶槓', scoreSwing: 16 });

    // Custom bigHandMinFaan filters out 7-faan win when threshold is raised to 8.
    const strict = extractMatchHighlights(frames, { bigHandMinFaan: 8 });
    expect(strict.some((hl) => hl.kind === 'big-hand')).toBe(false);
    expect(strict.some((hl) => hl.kind === 'clutch-win')).toBe(true);
  });

  it('detects multi-seat tenpai-race in omniscient mode while hiding opponent tenpai under povSeat', () => {
    const tenpaiSeat0: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      h('E', 0),
      h('E', 1),
    ];
    const tenpaiSeat1: Tile[] = [
      s('man', 4, 0),
      s('man', 5, 0),
      s('man', 6, 0),
      s('pin', 1, 0),
      s('pin', 2, 0),
      s('pin', 3, 0),
      s('sou', 1, 0),
      s('sou', 2, 0),
      s('sou', 3, 0),
      s('man', 7, 0),
      s('man', 8, 0),
      h('Z', 0),
      h('Z', 1),
    ];
    const tenpaiSeat2: Tile[] = [
      s('man', 1, 1),
      s('man', 2, 1),
      s('man', 3, 1),
      s('pin', 7, 0),
      s('pin', 8, 0),
      s('pin', 9, 0),
      s('sou', 7, 1),
      s('sou', 8, 1),
      s('sou', 9, 1),
      s('pin', 4, 1),
      s('pin', 5, 1),
      h('F', 0),
      h('F', 1),
    ];

    const preState: GameState = {
      ...emptyState(CASUAL_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        0: [...tenpaiSeat0, h('N', 0)],
        1: tenpaiSeat1,
        2: tenpaiSeat2,
        3: [],
      },
      wall: new Array(28).fill(s('pin', 9, 3)),
      deadWall: [h('B', 3)],
    };
    const postState: GameState = {
      ...preState,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...preState.hands, 0: tenpaiSeat0 },
      discards: { 0: [h('N', 0)], 1: [], 2: [], 3: [] },
      discardOrder: [{ tile: h('N', 0), from: 0 }],
      lastDiscard: { tile: h('N', 0), from: 0 },
    };

    const frames: ReplayFrameLike[] = [
      { seq: 0, state: preState, events: [] },
      { seq: 1, state: postState, events: [{ t: 'discarded', seat: 0, tile: h('N', 0) }] },
    ];

    const omniscient = extractMatchHighlights(frames);
    const race = omniscient.find((hl) => hl.kind === 'tenpai-race');
    expect(race).toBeDefined();
    expect(race?.headline).toBe('3-way tenpai race');
    expect(race?.detail).toContain('Seat 1 vs Seat 2 vs Seat 3');
    expect(race?.facts).toMatchObject({ kind: 'tenpai-race', seats: [0, 1, 2] });
    expect(race?.frameIndex).toBe(1);

    // Fog-of-war POV mode must never reveal opponents' concealed tenpai hands.
    const pov = extractMatchHighlights(frames, { povSeat: 0 });
    expect(pov.some((hl) => hl.kind === 'tenpai-race')).toBe(false);
  });

  it('detects bold-fold under critical exposed flush threat and turning-point on major blunders', () => {
    // 1. Bold Fold: Seat 1 shows 3 exposed man melds; Seat 0 holds live 5m (high danger) and pitches
    //    100% safe genbutsu 9p instead.
    const oppMelds: Meld[] = [
      { kind: 'chi', tiles: [s('man', 1, 0), s('man', 2, 0), s('man', 3, 0)], from: 0 },
      { kind: 'chi', tiles: [s('man', 7, 0), s('man', 8, 0), s('man', 9, 0)], from: 0 },
      { kind: 'peng', tiles: [s('man', 9, 1), s('man', 9, 2), s('man', 9, 3)], from: 2 },
    ];
    const foldHand: Tile[] = [
      s('pin', 9, 1), // safe genbutsu
      s('man', 4, 0),
      s('man', 5, 0), // high-danger flush middle tile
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
    const foldPre: GameState = {
      ...emptyState(CASUAL_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: foldHand, 1: [], 2: [], 3: [] },
      melds: { 0: [], 1: oppMelds, 2: [], 3: [] },
      discards: {
        0: [s('sou', 2, 0)],
        1: [s('pin', 9, 0), s('sou', 3, 0), s('pin', 1, 0), s('sou', 7, 0)],
        2: [s('pin', 9, 2)],
        3: [s('pin', 9, 3)],
      },
      discardOrder: [
        { tile: s('pin', 9, 0), from: 1 },
        { tile: s('sou', 3, 0), from: 1 },
        { tile: s('pin', 1, 0), from: 1 },
        { tile: s('sou', 7, 0), from: 1 },
      ],
      wall: new Array(12).fill(s('sou', 1, 2)),
      deadWall: [h('N', 3)],
    };
    const foldPost: GameState = {
      ...foldPre,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...foldPre.hands, 0: removeFirstFace(foldHand, s('pin', 9, 1)) },
      discards: { ...foldPre.discards, 0: [...foldPre.discards[0], s('pin', 9, 1)] },
      discardOrder: [...foldPre.discardOrder, { tile: s('pin', 9, 1), from: 0 }],
      lastDiscard: { tile: s('pin', 9, 1), from: 0 },
    };

    const foldHighlights = extractMatchHighlights(
      [
        { seq: 0, state: foldPre, events: [] },
        { seq: 1, state: foldPost, events: [{ t: 'discarded', seat: 0, tile: s('pin', 9, 1) }] },
      ],
      { povSeat: 0 },
    );
    const boldFold = foldHighlights.find((hl) => hl.kind === 'bold-fold');
    expect(boldFold).toBeDefined();
    expect(boldFold?.seat).toBe(0);
    expect(boldFold?.frameIndex).toBe(1);
    expect(boldFold?.headline).toContain('flush');
    expect(boldFold?.detail).toContain('9p');
    expect(boldFold?.facts).toMatchObject({
      kind: 'fold',
      discarded: s('pin', 9, 1),
      threatSeat: 1,
      threat: 'flush',
    });

    // 2. Turning Point: breaking tenpai by discarding 4s instead of isolated floater 1p.
    const blunderHand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 1, 0),
    ];
    const blunderPre: GameState = {
      ...emptyState(CASUAL_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: blunderHand, 1: [], 2: [], 3: [] },
      wall: new Array(32).fill(s('man', 9, 3)),
      deadWall: [h('N', 3)],
    };
    const blunderPost: GameState = {
      ...blunderPre,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...blunderPre.hands, 0: removeFirstFace(blunderHand, s('sou', 4, 0)) },
      discards: { 0: [s('sou', 4, 0)], 1: [], 2: [], 3: [] },
      discardOrder: [{ tile: s('sou', 4, 0), from: 0 }],
      lastDiscard: { tile: s('sou', 4, 0), from: 0 },
    };

    const tpHighlights = extractMatchHighlights([
      { seq: 10, state: blunderPre, events: [] },
      { seq: 11, state: blunderPost, events: [{ t: 'discarded', seat: 0, tile: s('sou', 4, 0) }] },
    ]);
    const tp = tpHighlights.find((hl) => hl.kind === 'turning-point');
    expect(tp).toBeDefined();
    expect(tp?.seat).toBe(0);
    expect(tp?.frameIndex).toBe(1);
    expect(tp?.headline).toBe('Match turning point');
    expect(tp?.detail).toContain('Broke tenpai');
    expect(tp?.facts).toMatchObject({
      kind: 'discard',
      tile: s('sou', 4, 0),
      best: s('pin', 1, 0),
      mistake: 'broke-tenpai',
    });

    // 3. Turning point: passing on the winning tile.
    const missPre: GameState = {
      ...blunderPre,
      phase: 'awaitingClaims',
      turn: 3,
      hasDrawn: false,
      drewThisTurn: false,
      hands: { 0: blunderHand.slice(0, 13), 1: [], 2: [], 3: [] },
      lastDiscard: { tile: s('sou', 3), from: 3 },
      pendingClaims: {
        discard: { tile: s('sou', 3), from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
    };
    const missed = reduce(
      missPre,
      { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
      1_700_000_000_500,
    );
    const [miss] = extractMatchHighlights([
      { seq: 0, state: missPre, events: [] },
      { seq: 1, ...missed },
    ]);
    expect(miss?.detail).toContain('Missed winning claim on 3s');
    expect(miss?.facts).toEqual({
      kind: 'claim',
      tile: s('sou', 3),
      chosen: 'pass',
      best: 'hu',
      missedWin: true,
    });
  });

  it('extracts deterministic, capped, sorted highlights on a real 4-hand match', () => {
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 55,
      handCount: 4,
      seat0Strategy: 'suboptimal',
    });

    const a = extractMatchHighlights(frames);
    const b = extractMatchHighlights(frames);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
    expect(a.length).toBeLessThanOrEqual(8);

    // Unique IDs, bounded importance, descending importance ordering.
    expect(new Set(a.map((hl) => hl.id)).size).toBe(a.length);
    for (let i = 0; i < a.length; i++) {
      const hl = a[i]!;
      expect(hl.importance).toBeGreaterThanOrEqual(1);
      expect(hl.importance).toBeLessThanOrEqual(100);
      expect(hl.frameIndex).toBeGreaterThanOrEqual(0);
      expect(hl.frameIndex).toBeLessThan(frames.length);
      expect(hl.handNumber).toBeGreaterThanOrEqual(1);
      expect(hl.handNumber).toBeLessThanOrEqual(4);
      if (i > 0) expect(hl.importance).toBeLessThanOrEqual(a[i - 1]!.importance);
    }

    // `maxHighlights` cap & `sortBy: 'chronological'`.
    const capped = extractMatchHighlights(frames, { maxHighlights: 2, sortBy: 'chronological' });
    expect(capped.length).toBeLessThanOrEqual(2);
    if (capped.length === 2) {
      expect(capped[0]!.frameIndex).toBeLessThanOrEqual(capped[1]!.frameIndex);
    }
  });

  it('picks out candidate moments instead of analysing every decision in the match', () => {
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 55,
      handCount: 4,
      seat0Strategy: 'suboptimal',
    });
    const cost = (run: () => unknown) => countHandEvaluations(run).evaluations;
    const fullAnalysis = SEATS.map((seat) => cost(() => analyzeMatchFrames(frames, seat)));
    const allSeats = fullAnalysis.reduce((sum, n) => sum + n, 0);

    const pov = cost(() => extractMatchHighlights(frames, { povSeat: 0 }));
    const omniscient = cost(() => extractMatchHighlights(frames));
    expect(pov).toBeLessThan(fullAnalysis[0]! / 2);
    expect(omniscient).toBeLessThan(allSeats / 2);
  });

  it('is strictly fog-of-war invariant under povSeat when mutating hidden hands, wall, deadWall, and opponent concealed gangs', () => {
    const baseFrames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 88,
      handCount: 3,
      seat0Strategy: 'suboptimal',
    });

    const withOppConcealed = baseFrames.map((f, idx) => {
      if (idx === Math.floor(baseFrames.length / 2) && f.state.phase !== 'waiting') {
        const oppGang: Meld = {
          kind: 'gang-concealed',
          tiles: [h('Z', 0), h('Z', 1), h('Z', 2), h('Z', 3)],
        };
        return {
          ...f,
          state: {
            ...f.state,
            melds: { ...f.state.melds, 2: [...f.state.melds[2], oppGang] },
          },
        };
      }
      return f;
    });

    const scrambled: ReplayFrameLike[] = withOppConcealed.map((f) => {
      const st = f.state;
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
          wall: st.wall.map((_, i) => s('man', ((i % 9) + 1) as 1, (i % 4) as 0)),
          deadWall: st.deadWall.map((_, i) => h('B', (i % 4) as 0)),
          hands: scrambledHands,
          melds: scrambledMelds,
        },
      };
    });

    const orig = extractMatchHighlights(withOppConcealed, { povSeat: 0 });
    const mut = extractMatchHighlights(scrambled, { povSeat: 0 });
    expect(mut).toEqual(orig);
  });

  it('handles empty, waiting-only, and maxHighlights: 0 gracefully', () => {
    expect(extractMatchHighlights([])).toEqual([]);
    expect(
      extractMatchHighlights([{ seq: 0, state: emptyState(CASUAL_RULES), events: [] }]),
    ).toEqual([]);
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 12,
      handCount: 1,
    });
    expect(extractMatchHighlights(frames, { maxHighlights: 0 })).toEqual([]);
  });

  it('reuses a shared ReplayAnalysisContext with zero re-grading and matches standalone output in omniscient and POV modes', () => {
    const frames = recordMultiHandReplay({
      rules: CASUAL_RULES,
      baseSeed: 63,
      handCount: 3,
      seat0Strategy: 'suboptimal',
    });

    const ctx = createReplayAnalysisContext(frames);
    compareSeatAccuracy(frames, { includeClaims: true, context: ctx });

    const rankSpy = vi.spyOn(heuristicModule, 'rankDiscards');
    const claimSpy = vi.spyOn(replayFramesModule, 'claimAnswerBetween');
    try {
      const sharedOmniscient = extractMatchHighlights(frames, { context: ctx });
      const sharedPov = SEATS.map((seat) =>
        extractMatchHighlights(frames, { povSeat: seat, context: ctx }),
      );
      expect(rankSpy.mock.calls.length).toBe(0);
      expect(claimSpy.mock.calls.length).toBe(0);

      expect(sharedOmniscient).toEqual(extractMatchHighlights(structuredClone(frames)));
      for (const seat of SEATS) {
        expect(sharedPov[seat]).toEqual(
          extractMatchHighlights(structuredClone(frames), { povSeat: seat }),
        );
      }
    } finally {
      rankSpy.mockRestore();
      claimSpy.mockRestore();
    }
  });

  it('never evicts a severity-200 dead-wait tenpai blunder behind 3+ ordinary +1 shanten blunders and stays aligned with analyzeMatchFrames', () => {
    // Hand 1: Seat 0 makes 4 separate +1 shanten non-tenpai blunders (breaking 45s / 23p etc.).
    // Hand 2: Seat 0 holds tenpai 123p 789p 456s 88s 3m 5m 6m with all 4 copies of 4m dead in discards
    //         and discards 6m -> walks into a dead wait (beforeSh=0, afterSh=0, severity 204 > 150+!).
    const oneShantenHand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('man', 7, 0),
      s('man', 8, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
      h('E', 0),
      h('N', 0),
    ];
    const frames: ReplayFrameLike[] = [];
    let seq = 0;

    // 4 ordinary +1 shanten blunders in Hand 1 (discarding 4s instead of isolated E/N).
    for (let k = 0; k < 4; k++) {
      const pre: GameState = {
        ...emptyState(CASUAL_RULES),
        seed: 100,
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: { 0: oneShantenHand, 1: [], 2: [], 3: [] },
        wall: new Array(40 - k * 4).fill(s('sou', 1, 3)),
        deadWall: [h('B', 3)],
      };
      const post: GameState = {
        ...pre,
        phase: 'awaitingClaims',
        hasDrawn: false,
        drewThisTurn: false,
        hands: { ...pre.hands, 0: removeFirstFace(oneShantenHand, s('sou', 4, 0)) },
        discards: { 0: [s('sou', 4, 0)], 1: [], 2: [], 3: [] },
        discardOrder: [{ tile: s('sou', 4, 0), from: 0 }],
        lastDiscard: { tile: s('sou', 4, 0), from: 0 },
      };
      frames.push({
        seq: seq++,
        state: pre,
        events: k === 0 ? [{ t: 'handStarted', seed: 100 }] : [],
      });
      frames.push({
        seq: seq++,
        state: post,
        events: [{ t: 'discarded', seat: 0, tile: s('sou', 4, 0) }],
      });
    }

    // Hand 2: severity-200 dead-wait tenpai blunder (beforeSh=0, afterSh=0).
    const deadWaitHand: Tile[] = [
      s('pin', 1, 0),
      s('pin', 2, 0),
      s('pin', 3, 0),
      s('pin', 7, 0),
      s('pin', 8, 0),
      s('pin', 9, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('sou', 6, 0),
      s('sou', 8, 0),
      s('sou', 8, 1),
      s('man', 3, 0),
      s('man', 5, 0),
      s('man', 6, 0),
    ];
    const deadPre: GameState = {
      ...emptyState(CASUAL_RULES),
      seed: 101,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: deadWaitHand, 1: [], 2: [], 3: [] },
      discards: {
        0: [s('man', 4, 0)],
        1: [s('man', 4, 1)],
        2: [s('man', 4, 2)],
        3: [s('man', 4, 3)],
      },
      wall: new Array(30).fill(s('sou', 1, 3)),
      deadWall: [h('B', 3)],
    };
    const deadPost: GameState = {
      ...deadPre,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...deadPre.hands, 0: removeFirstFace(deadWaitHand, s('man', 6, 0)) },
      discards: { ...deadPre.discards, 0: [...deadPre.discards[0], s('man', 6, 0)] },
      discardOrder: [{ tile: s('man', 6, 0), from: 0 }],
      lastDiscard: { tile: s('man', 6, 0), from: 0 },
    };
    frames.push({ seq: seq++, state: deadPre, events: [{ t: 'handStarted', seed: 101 }] });
    const deadWaitFrameIndex = frames.length;
    frames.push({
      seq: seq++,
      state: deadPost,
      events: [{ t: 'discarded', seat: 0, tile: s('man', 6, 0) }],
    });

    const ctx = createReplayAnalysisContext(frames);
    const matchAnalysis = analyzeMatchFrames(frames, 0, { context: ctx });
    expect(matchAnalysis.biggestTurningPoint?.seq).toBe(deadWaitFrameIndex);

    // Shared context (`hasFull === true`) must preserve the Hand 2 dead-wait blunder.
    const shared = extractMatchHighlights(frames, { povSeat: 0, context: ctx });
    const sharedTp = shared.find((hl) => hl.kind === 'turning-point');
    expect(sharedTp).toBeDefined();
    expect(sharedTp?.handNumber).toBe(2);
    expect(sharedTp?.frameIndex).toBe(deadWaitFrameIndex);
    expect(sharedTp?.facts).toMatchObject({ kind: 'discard', mistake: 'dead-wait' });

    // Standalone mode (`hasFull === false`) must also preserve it and match shared output exactly.
    const standalone = extractMatchHighlights(structuredClone(frames), { povSeat: 0 });
    expect(standalone).toEqual(shared);
  });

  it('keeps 1-shanten dead-wait turning points and skips totalBlunders inflation on optimal discards over 0-ukeire shapes', () => {
    const threeMelds: Meld[] = [
      { kind: 'chi', tiles: [s('sou', 1, 0), s('sou', 2, 0), s('sou', 3, 0)], from: 3 },
      { kind: 'chi', tiles: [s('sou', 4, 0), s('sou', 5, 0), s('sou', 6, 0)], from: 3 },
      { kind: 'chi', tiles: [s('sou', 7, 0), s('sou', 8, 0), s('sou', 9, 0)], from: 3 },
    ];
    // 1m 3m E S W with 1m/2m/3m/E/S/W all exhausted in discards:
    //   - All 1-shanten discards (E/S/W) have 0 live ukeire.
    //   - Discarding 1m (afterSh=2 > beforeSh=1) is OPTIMAL (8 live copies on 4m/5m).
    //   - Discarding 3m (afterSh=2 > beforeSh=1) is a critical dead-wait blunder (severity 208).
    const deadPoolHand: Tile[] = [s('man', 1, 0), s('man', 3, 0), h('E', 0), h('S', 0), h('W', 0)];
    const exhaustedDiscards: Tile[] = [
      s('man', 1, 1),
      s('man', 1, 2),
      s('man', 1, 3),
      s('man', 2, 0),
      s('man', 2, 1),
      s('man', 2, 2),
      s('man', 2, 3),
      s('man', 3, 1),
      s('man', 3, 2),
      s('man', 3, 3),
      h('E', 1),
      h('E', 2),
      h('E', 3),
      h('S', 1),
      h('S', 2),
      h('S', 3),
      h('W', 1),
      h('W', 2),
      h('W', 3),
    ];

    // Scenario A: Hand 1 has a tenpai dead-wait blunder (severity 204), Hand 2 has a 1-shanten
    // dead-wait blunder (severity 208 > 204). Standalone mode must agree with full-context mode.
    const tenpaiDeadHand: Tile[] = [
      s('pin', 1, 0),
      s('pin', 2, 0),
      s('pin', 3, 0),
      s('pin', 7, 0),
      s('pin', 8, 0),
      s('pin', 9, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('sou', 6, 0),
      s('sou', 8, 0),
      s('sou', 8, 1),
      s('man', 3, 0),
      s('man', 5, 0),
      s('man', 6, 0),
    ];
    const h1Pre: GameState = {
      ...emptyState(CASUAL_RULES),
      seed: 201,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: tenpaiDeadHand, 1: [], 2: [], 3: [] },
      discards: {
        0: [s('man', 4, 0)],
        1: [s('man', 4, 1)],
        2: [s('man', 4, 2)],
        3: [s('man', 4, 3)],
      },
      wall: new Array(30).fill(s('sou', 1, 3)),
      deadWall: [h('B', 3)],
    };
    const h1Post: GameState = {
      ...h1Pre,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...h1Pre.hands, 0: removeFirstFace(tenpaiDeadHand, s('man', 6, 0)) },
      discards: { ...h1Pre.discards, 0: [...h1Pre.discards[0], s('man', 6, 0)] },
      discardOrder: [{ tile: s('man', 6, 0), from: 0 }],
      lastDiscard: { tile: s('man', 6, 0), from: 0 },
    };

    const h2Pre: GameState = {
      ...emptyState(CASUAL_RULES),
      seed: 202,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: deadPoolHand, 1: [], 2: [], 3: [] },
      melds: { 0: threeMelds, 1: [], 2: [], 3: [] },
      discards: { 0: exhaustedDiscards, 1: [], 2: [], 3: [] },
      wall: new Array(24).fill(s('pin', 9, 3)),
      deadWall: [h('B', 3)],
    };
    const h2PostDead: GameState = {
      ...h2Pre,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...h2Pre.hands, 0: removeFirstFace(deadPoolHand, s('man', 3, 0)) },
      discards: { ...h2Pre.discards, 0: [...exhaustedDiscards, s('man', 3, 0)] },
      discardOrder: [{ tile: s('man', 3, 0), from: 0 }],
      lastDiscard: { tile: s('man', 3, 0), from: 0 },
    };

    const deadWaitFrames: ReplayFrameLike[] = [
      { seq: 0, state: h1Pre, events: [{ t: 'handStarted', seed: 201 }] },
      { seq: 1, state: h1Post, events: [{ t: 'discarded', seat: 0, tile: s('man', 6, 0) }] },
      { seq: 2, state: h2Pre, events: [{ t: 'handStarted', seed: 202 }] },
      { seq: 3, state: h2PostDead, events: [{ t: 'discarded', seat: 0, tile: s('man', 3, 0) }] },
    ];
    const dwCtx = createReplayAnalysisContext(deadWaitFrames);
    const dwMatch = analyzeMatchFrames(deadWaitFrames, 0, { context: dwCtx });
    expect(dwMatch.biggestTurningPoint?.seq).toBe(3);

    const dwShared = extractMatchHighlights(deadWaitFrames, { povSeat: 0, context: dwCtx });
    const dwStandalone = extractMatchHighlights(structuredClone(deadWaitFrames), { povSeat: 0 });
    expect(dwStandalone).toEqual(dwShared);
    expect(dwStandalone.find((hl) => hl.kind === 'turning-point')?.frameIndex).toBe(3);

    // Scenario B: Optimal shanten-worsening discard over 0-ukeire shapes (discarding 1m from
    // `deadPoolHand`) must NOT inflate `totalBlunders` or importance vs full-context analysis.
    const ordinaryHand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('man', 7, 0),
      s('man', 8, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
      h('E', 0),
      h('N', 0),
    ];
    const ordPre: GameState = {
      ...emptyState(CASUAL_RULES),
      seed: 203,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: ordinaryHand, 1: [], 2: [], 3: [] },
      wall: new Array(32).fill(s('sou', 1, 3)),
      deadWall: [h('B', 3)],
    };
    const ordPost: GameState = {
      ...ordPre,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...ordPre.hands, 0: removeFirstFace(ordinaryHand, s('sou', 4, 0)) },
      discards: { 0: [s('sou', 4, 0)], 1: [], 2: [], 3: [] },
      discardOrder: [{ tile: s('sou', 4, 0), from: 0 }],
      lastDiscard: { tile: s('sou', 4, 0), from: 0 },
    };
    const h2PostOptimal: GameState = {
      ...h2Pre,
      phase: 'awaitingClaims',
      hasDrawn: false,
      drewThisTurn: false,
      hands: { ...h2Pre.hands, 0: removeFirstFace(deadPoolHand, s('man', 1, 0)) },
      discards: { ...h2Pre.discards, 0: [...exhaustedDiscards, s('man', 1, 0)] },
      discardOrder: [{ tile: s('man', 1, 0), from: 0 }],
      lastDiscard: { tile: s('man', 1, 0), from: 0 },
    };
    const optFrames: ReplayFrameLike[] = [
      { seq: 0, state: ordPre, events: [{ t: 'handStarted', seed: 203 }] },
      { seq: 1, state: ordPost, events: [{ t: 'discarded', seat: 0, tile: s('sou', 4, 0) }] },
      { seq: 2, state: h2Pre, events: [{ t: 'handStarted', seed: 202 }] },
      { seq: 3, state: h2PostOptimal, events: [{ t: 'discarded', seat: 0, tile: s('man', 1, 0) }] },
    ];
    const optCtx = createReplayAnalysisContext(optFrames);
    const optMatch = analyzeMatchFrames(optFrames, 0, { context: optCtx });
    expect(optMatch.totalBlunders).toBe(1);

    const optShared = extractMatchHighlights(optFrames, { povSeat: 0, context: optCtx });
    const optStandalone = extractMatchHighlights(structuredClone(optFrames), { povSeat: 0 });
    expect(optStandalone).toEqual(optShared);
    expect(optStandalone.find((hl) => hl.kind === 'turning-point')?.importance).toBe(73);
  });
});
