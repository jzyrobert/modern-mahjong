import {
  computeHandPayout,
  DEFAULT_RULES,
  emptyState,
  formatHandNotation,
  type GameState,
  type HandNotationErrorCode,
  parseHandNotation,
  RULE_PRESETS,
  rawFaan,
  SCORING_RULES,
  scoreHand,
  type Tile,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '../../i18n';
import { buildReplayFixture } from '../../replay/fixture';
import { faanLimitNote } from '../faanLimit';
import { formatWaitShapeBadge } from '../match/waitShapeLabels';
import {
  appendTileToHand,
  applyHandUpgradeSwap,
  buildCalculatorPath,
  buildCalculatorPathForRule,
  buildCalculatorPathFromHand,
  buildCalculatorPathFromState,
  buildCalculatorShareUrl,
  CALCULATOR_PALETTE_GROUPS,
  CALCULATOR_PRESETS,
  calculatorFaanCapOptions,
  canAddTileFace,
  countTileFaceCopies,
  DEFAULT_CALCULATOR_CONTEXT,
  dropImpossibleOpeningWin,
  effectiveHandTileCount,
  evaluateCalculatorNotation,
  formatCalculatorWind,
  formatDecomposedGroupLabel,
  formatNotationError,
  formatRemoveMeldLabel,
  formatTaatsuKindLabel,
  OPENING_WINS,
  parseCalculatorSearchParams,
  removeConcealedTileAt,
  removeMeldAt,
  simulateCalculatorDiscard,
  withKongReplacement,
  withLastTile,
  withOpeningWin,
  withRobbingKong,
  withSelfDraw,
} from './calculatorHelpers';

/** Follow a calculator link and return the pattern names of the win it shows. */
function patternsAt(link: string): string[] {
  const { notation, context } = parseCalculatorSearchParams(link.slice('/calculator'.length));
  const ev = evaluateCalculatorNotation(notation ?? '', context);
  if (ev.kind !== 'ok' || ev.result.mode !== 'win') throw new Error(`not a win: ${link}`);
  return ev.result.entries.map((e) => e.name);
}

describe('calculatorHelpers', () => {
  it('exposes all 34 unique tile faces across the 4 palette groups', () => {
    const total = CALCULATOR_PALETTE_GROUPS.reduce((sum, g) => sum + g.tiles.length, 0);
    expect(total).toBe(34);
  });

  it('evaluates all four built-in HK Mahjong presets as winning hands with expected yaku', () => {
    const expectedYaku: Record<string, string> = {
      'full-flush': '清一色',
      'small-three-dragons': '小三元',
      'big-three-dragons': '大三元',
      'thirteen-orphans': '十三幺',
    };

    for (const preset of CALCULATOR_PRESETS) {
      const ev = evaluateCalculatorNotation(preset.notation, DEFAULT_CALCULATOR_CONTEXT);
      expect(ev.kind, preset.id).toBe('ok');
      if (ev.kind === 'ok') {
        expect(ev.result.mode, preset.id).toBe('win');
        if (ev.result.mode === 'win') {
          expect(ev.result.faan).toBeGreaterThanOrEqual(5);
          const names = ev.result.entries.map((e) => e.name);
          expect(names, preset.id).toContain(expectedYaku[preset.id]);
        }
      }
    }
  });

  it('evaluates 13-tile tenpai hands in waiting mode with waits, shape, and yaku targets', () => {
    const ev = evaluateCalculatorNotation('123m 456p 789s 23m CC', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind === 'ok') {
      expect(ev.result.mode).toBe('waiting');
      if (ev.result.mode === 'waiting') {
        expect(ev.result.shanten).toBe(0);
        expect(ev.result.waitShape?.kind).toBe('ryanmen');
        expect(ev.result.waitBreakdown.length).toBe(2);
      }
    }
  });

  it('evaluates 14-tile non-winning hands in discard mode with ranked ukeire recommendations', () => {
    const ev = evaluateCalculatorNotation('123m 456p 789s 23m 9s CC', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind === 'ok') {
      expect(ev.result.mode).toBe('discard');
      if (ev.result.mode === 'discard') {
        expect(ev.result.shanten).toBe(0);
        expect(ev.result.ranked.length).toBeGreaterThan(0);
        expect(ev.result.ranked[0]?.shanten).toBe(0);
        expect(ev.result.ranked[0]?.ukeire).toBeGreaterThan(0);
      }
    }
  });

  it('applies hk-exponential payout and extendedYaku toggles cleanly', () => {
    const linear = evaluateCalculatorNotation('123m 456m 789m 222m 55m', {
      ...DEFAULT_CALCULATOR_CONTEXT,
      hkExponential: false,
      extendedYaku: false,
    });
    const exp = evaluateCalculatorNotation('123m 456m 789m 222m 55m', {
      ...DEFAULT_CALCULATOR_CONTEXT,
      hkExponential: true,
      extendedYaku: true,
    });
    expect(linear.kind).toBe('ok');
    expect(exp.kind).toBe('ok');
    if (
      linear.kind === 'ok' &&
      linear.result.mode === 'win' &&
      exp.kind === 'ok' &&
      exp.result.mode === 'win'
    ) {
      expect(exp.result.faan).toBeGreaterThan(linear.result.faan);
      expect(exp.result.winnerPoints).toBeGreaterThan(linear.result.winnerPoints);
    }
  });

  it('enforces the 4-copy per-face limit and 14-tile cap when appending tiles', () => {
    const oneMan: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
    let hand: Tile[] = [];
    for (let i = 0; i < 4; i++) {
      expect(canAddTileFace(hand, [], oneMan)).toBe(true);
      const next = appendTileToHand(hand, [], oneMan);
      expect(next).not.toBeNull();
      hand = next!;
    }
    expect(canAddTileFace(hand, [], oneMan)).toBe(false);
    expect(appendTileToHand(hand, [], oneMan)).toBeNull();
    expect(countTileFaceCopies(hand, []).size).toBe(1);

    // Removing a tile re-enables adding and preserves round-trip notation.
    const trimmed = removeConcealedTileAt(hand, 1);
    expect(trimmed).toHaveLength(3);
    expect(canAddTileFace(trimmed, [], oneMan)).toBe(true);
    expect(formatHandNotation(trimmed)).toBe('111m');

    // Exposed melds count as 3 effective tiles toward the 14-tile limit.
    const parsedWithMeld = parseHandNotation('123m 456p 789s EE [CCC]');
    expect(parsedWithMeld.ok).toBe(true);
    if (parsedWithMeld.ok) {
      expect(effectiveHandTileCount(parsedWithMeld.concealed, parsedWithMeld.melds)).toBe(14);
      expect(canAddTileFace(parsedWithMeld.concealed, parsedWithMeld.melds, oneMan)).toBe(false);
    }
  });

  it('handles blank input and malformed notation gracefully', () => {
    expect(evaluateCalculatorNotation('   ', DEFAULT_CALCULATOR_CONTEXT)).toEqual({
      kind: 'empty',
    });
    const bad = evaluateCalculatorNotation('11111m', DEFAULT_CALCULATOR_CONTEXT);
    expect(bad.kind).toBe('error');
  });

  it.each(['123456789m22233m + 9p', '123m123m123p123p1234s', '[1111m][2222m][3333m][4444m]55m5p'])(
    'reports %s as too long and keeps its tiles so one can be tapped away',
    (notation) => {
      const ev = evaluateCalculatorNotation(notation, DEFAULT_CALCULATOR_CONTEXT);
      if (ev.kind !== 'error' || ev.reason !== 'too-many-tiles') {
        throw new Error(`expected a too-many-tiles error, got ${ev.kind}`);
      }
      const { concealed, melds, winningTile } = ev.parsed;
      expect(effectiveHandTileCount(concealed, melds, winningTile)).toBeGreaterThan(14);
    },
  );

  it('formats wind labels across all 3 locales', () => {
    expect(formatCalculatorWind('E', 'en')).toContain('East');
    expect(formatCalculatorWind('E', 'zh-HK')).toBe('東');
    expect(formatCalculatorWind('E', 'zh-Hans')).toBe('东');
  });

  it('evaluates + <tile> winning-tile notation and counts it toward the 4-copy and 14-tile limits', () => {
    const ev = evaluateCalculatorNotation('123m 456p 789s 23m CC + 1m', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind === 'ok') {
      expect(ev.parsed.winningTile).toBeDefined();
      expect(ev.canonical).toContain('+ 1m');
      expect(ev.result.mode).toBe('win');
      expect(
        effectiveHandTileCount(ev.parsed.concealed, ev.parsed.melds, ev.parsed.winningTile),
      ).toBe(14);
      const oneMan: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
      expect(
        canAddTileFace(ev.parsed.concealed, ev.parsed.melds, oneMan, ev.parsed.winningTile),
      ).toBe(false);
    }
  });

  it('serializes and parses shareable /calculator?h=... deep links losslessly', () => {
    const ctx = {
      selfDraw: false,
      seatWind: 'S' as const,
      prevailingWind: 'W' as const,
      faanMin: 3 as const,
      faanCap: 10,
      extendedYaku: true,
      hkExponential: true,
      lastTile: true,
      robbingKong: true,
      gangReplacementCount: 2 as const,
      openingWin: null,
    };
    const path = buildCalculatorPath('123m 456p 789s 23m CC + 1m', ctx);
    expect(path.startsWith('/calculator?')).toBe(true);
    expect(path).toContain('last=1');
    expect(path).toContain('rob=1');
    expect(path).toContain('kong=2');
    expect(path).toContain('min=3');
    expect(path).toContain('cap=10');

    const shareUrl = buildCalculatorShareUrl(
      '123m 456p 789s 23m CC + 1m',
      ctx,
      'https://play.example.com/',
    );
    expect(shareUrl.startsWith('https://play.example.com/calculator?')).toBe(true);

    const parsed = parseCalculatorSearchParams(new URL(shareUrl).searchParams);
    expect(parsed.notation).toBe('12233m456p789sZZ + 1m');
    expect(parsed.context).toEqual(ctx);

    // Defaults remain compact and omit default query flags.
    const defaultPath = buildCalculatorPath('123m 456p', DEFAULT_CALCULATOR_CONTEXT);
    expect(defaultPath).toBe('/calculator?h=123m456p');
    const parsedDefault = parseCalculatorSearchParams({ h: '123m 456p' });
    expect(parsedDefault.notation).toBe('123m456p');
    expect(parsedDefault.context).toEqual(DEFAULT_CALCULATOR_CONTEXT);
  });

  it('builds Open in Calculator deep links from resolved hands without duplicating the winning tile', () => {
    const parsed = parseHandNotation('123m 456p 789s 23m 1m CC');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const winTile = parsed.concealed.find(
        (t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 1,
      )!;
      const path = buildCalculatorPathFromHand({
        concealed: parsed.concealed,
        melds: parsed.melds,
        winningTile: winTile,
        selfDraw: false,
        seatWind: 'N',
        prevailingWind: 'S',
        rules: { ...DEFAULT_RULES, extendedYaku: true, payoutMode: 'hk-exponential' },
      });
      const decoded = parseCalculatorSearchParams(path.slice('/calculator'.length));
      expect(decoded.context).toMatchObject({ extendedYaku: true, hkExponential: true });
      expect(decoded.notation).not.toBeNull();
      const ev = evaluateCalculatorNotation(decoded.notation!, decoded.context);
      expect(ev.kind).toBe('ok');
      if (ev.kind === 'ok') {
        expect(
          effectiveHandTileCount(ev.parsed.concealed, ev.parsed.melds, ev.parsed.winningTile),
        ).toBe(14);
        expect(ev.result.mode).toBe('win');
      }
    }
  });

  it('returns winning hand decompositions for standard, seven-pairs, and thirteen-orphans hands', () => {
    const std = evaluateCalculatorNotation('123m 456m 789m 222m 55m', DEFAULT_CALCULATOR_CONTEXT);
    expect(std.kind).toBe('ok');
    if (std.kind === 'ok' && std.result.mode === 'win') {
      expect(std.result.decomposition?.kind).toBe('standard');
      if (std.result.decomposition?.kind === 'standard') {
        expect(std.result.decomposition.groups).toHaveLength(4);
        expect(std.result.decomposition.pair).toHaveLength(2);
        expect(formatDecomposedGroupLabel(std.result.decomposition.groups[0]!, 'en')).toBe('Run');
        expect(formatDecomposedGroupLabel(std.result.decomposition.groups[0]!, 'zh-HK')).toBe(
          '順子',
        );
      }
    }

    const pairs = evaluateCalculatorNotation(
      '11m 33m 55p 77p 22s 88s EE',
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(pairs.kind).toBe('ok');
    if (pairs.kind === 'ok' && pairs.result.mode === 'win') {
      expect(pairs.result.decomposition?.kind).toBe('seven-pairs');
    }

    const orphans = evaluateCalculatorNotation(
      '19m 19p 19s ESWNCFB 1m',
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(orphans.kind).toBe('ok');
    if (orphans.kind === 'ok' && orphans.result.mode === 'win') {
      expect(orphans.result.decomposition?.kind).toBe('thirteen-orphans');
    }
  });

  it('attaches shanten structure breakdowns for waiting and discard hands and formats taatsu labels', () => {
    const waiting = evaluateCalculatorNotation('123m 456p 789s 23m CC', DEFAULT_CALCULATOR_CONTEXT);
    expect(waiting.kind).toBe('ok');
    if (waiting.kind === 'ok') {
      expect(waiting.result.mode).toBe('waiting');
      expect(waiting.structure).toBeDefined();
      expect(waiting.structure?.groups).toHaveLength(3);
      expect(waiting.structure?.pairs).toHaveLength(1);
      expect(waiting.structure?.taatsu).toHaveLength(1);
      expect(waiting.structure?.taatsu[0]?.kind).toBe('ryanmen');
    }

    const discard = evaluateCalculatorNotation(
      '123m 456p 789s 23m 9s CC',
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(discard.kind).toBe('ok');
    if (discard.kind === 'ok') {
      expect(discard.result.mode).toBe('discard');
      expect(discard.structure).toBeDefined();
      expect(discard.structure?.isolated.length).toBeGreaterThanOrEqual(1);
    }

    expect(formatTaatsuKindLabel('ryanmen', 'en')).toBe('Two-sided');
    expect(formatTaatsuKindLabel('kanchan', 'zh-HK')).toBe('嵌張搭');
    expect(formatTaatsuKindLabel('penchan', 'zh-Hans')).toBe('边张搭');
  });

  it('includes the + <winningTile> suffix in Hand Structure for both discard and waiting hands', () => {
    // 14-tile non-winning hand with `+ 9s`: must include 9s as an isolated tile.
    const discardWithPlus = evaluateCalculatorNotation(
      '123m456p789s23m55p + 9s',
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(discardWithPlus.kind).toBe('ok');
    if (discardWithPlus.kind === 'ok') {
      expect(discardWithPlus.result.mode).toBe('discard');
      expect(discardWithPlus.structure).toBeDefined();
      expect(discardWithPlus.structure?.groups).toHaveLength(3);
      expect(discardWithPlus.structure?.pairs).toHaveLength(1);
      expect(discardWithPlus.structure?.taatsu).toHaveLength(1);
      expect(discardWithPlus.structure?.isolated).toHaveLength(1);
      expect(discardWithPlus.structure?.isolated[0]).toMatchObject({
        kind: 'suit',
        suit: 'sou',
        rank: 9,
      });
    }

    // 12-tile waiting hand with `+ 2m`: 22m + 2m must form a 4th completed group (triplet), not a pair.
    const waitingWithPlus = evaluateCalculatorNotation(
      '123m456p789s22m + 2m',
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(waitingWithPlus.kind).toBe('ok');
    if (waitingWithPlus.kind === 'ok') {
      expect(waitingWithPlus.result.mode).toBe('waiting');
      expect(waitingWithPlus.structure).toBeDefined();
      expect(waitingWithPlus.structure?.groups).toHaveLength(4);
      expect(waitingWithPlus.structure?.pairs).toHaveLength(0);
      expect(waitingWithPlus.structure?.isolated).toHaveLength(0);
    }

    // Four exposed melds + single `+ 5m` tile (0 base concealed tiles) still produces a structure.
    const meldsOnlyWithPlus = evaluateCalculatorNotation(
      '[123m][456p][789s][222s] + 5m',
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(meldsOnlyWithPlus.kind).toBe('ok');
    if (meldsOnlyWithPlus.kind === 'ok') {
      expect(meldsOnlyWithPlus.result.mode).toBe('waiting');
      expect(meldsOnlyWithPlus.structure).toBeDefined();
      expect(meldsOnlyWithPlus.structure?.isolated).toHaveLength(1);
      expect(meldsOnlyWithPlus.structure?.isolated[0]).toMatchObject({
        kind: 'suit',
        suit: 'man',
        rank: 5,
      });
    }
  });

  it('simulates next-draw improvement probability for both optimal and what-if discard choices', () => {
    const ev = evaluateCalculatorNotation('123m 456p 789s 23m 9s CC', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind !== 'ok' || ev.result.mode !== 'discard') return;

    expect(ev.result.bestDiscardOutcome).toBeDefined();
    expect(ev.result.bestDiscardOutcome!.improvePct).toBeGreaterThan(0);

    const bestTile = ev.result.ranked[0]!.tile;
    const altTile = ev.result.ranked[ev.result.ranked.length - 1]!.tile;

    const bestSim = simulateCalculatorDiscard(ev.parsed, DEFAULT_CALCULATOR_CONTEXT, bestTile);
    const altSim = simulateCalculatorDiscard(ev.parsed, DEFAULT_CALCULATOR_CONTEXT, altTile);
    expect(bestSim).not.toBeNull();
    expect(altSim).not.toBeNull();
    expect(bestSim!.totalUnseenTiles).toBe(122);
    expect(bestSim!.totalImprovingCopies).toBeGreaterThan(0);
    expect(bestSim!.improvePct).toBeGreaterThan(0);
    expect(bestSim!.improvingFaces.length).toBeGreaterThan(0);
  });

  it('suggests 1-tile upgrades on 13-tile non-tenpai hands and applies swaps cleanly', () => {
    const ev = evaluateCalculatorNotation('123m 456p 789s 23m 9s C', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind !== 'ok' || ev.result.mode !== 'waiting') return;

    expect(ev.result.shanten).toBe(1);
    expect(ev.result.upgrades).toBeDefined();
    expect(ev.result.upgrades!.length).toBeGreaterThan(0);

    const bestUpgrade = ev.result.upgrades![0]!;
    expect(bestUpgrade.beforeShanten).toBe(1);
    expect(bestUpgrade.afterShanten).toBe(0);
    expect(bestUpgrade.reachesTenpai).toBe(true);

    const swapped = applyHandUpgradeSwap(ev.parsed.concealed, ev.parsed.melds, bestUpgrade);
    expect(swapped).not.toBeNull();
    expect(swapped).toHaveLength(13);

    const afterNotation = formatHandNotation(swapped!, ev.parsed.melds);
    const afterEv = evaluateCalculatorNotation(afterNotation, DEFAULT_CALCULATOR_CONTEXT);
    expect(afterEv.kind).toBe('ok');
    if (afterEv.kind === 'ok' && afterEv.result.mode === 'waiting') {
      expect(afterEv.result.shanten).toBe(0);
      expect(afterEv.result.waitBreakdown.length).toBeGreaterThan(0);
    }

    // Attempting to drop a tile not present in concealed returns null.
    const missingTile: Tile = { kind: 'honor', honor: 'N', copy: 0 };
    expect(
      applyHandUpgradeSwap(ev.parsed.concealed, ev.parsed.melds, {
        dropTile: missingTile,
        addFace: bestUpgrade.addFace,
      }),
    ).toBeNull();
  });

  it('evaluates situational win bonuses (lastTile, robbingKong, gangReplacementCount) accurately', () => {
    const baseNotation = '123m 456p 789s 222s 55m';

    const lastSelfDraw = evaluateCalculatorNotation(baseNotation, {
      ...DEFAULT_CALCULATOR_CONTEXT,
      selfDraw: true,
      lastTile: true,
    });
    expect(lastSelfDraw.kind).toBe('ok');
    if (lastSelfDraw.kind === 'ok' && lastSelfDraw.result.mode === 'win') {
      expect(lastSelfDraw.result.entries.map((e) => e.name)).toContain('海底撈月');
    }

    const robKong = evaluateCalculatorNotation(baseNotation, {
      ...DEFAULT_CALCULATOR_CONTEXT,
      selfDraw: false,
      robbingKong: true,
    });
    expect(robKong.kind).toBe('ok');
    if (robKong.kind === 'ok' && robKong.result.mode === 'win') {
      expect(robKong.result.entries.map((e) => e.name)).toContain('搶槓');
    }

    const kongBloom = evaluateCalculatorNotation(baseNotation, {
      ...DEFAULT_CALCULATOR_CONTEXT,
      selfDraw: true,
      gangReplacementCount: 1,
    });
    expect(kongBloom.kind).toBe('ok');
    if (kongBloom.kind === 'ok' && kongBloom.result.mode === 'win') {
      expect(kongBloom.result.entries.map((e) => e.name)).toContain('槓上開花');
    }

    const doubleKong = evaluateCalculatorNotation(baseNotation, {
      ...DEFAULT_CALCULATOR_CONTEXT,
      selfDraw: true,
      gangReplacementCount: 2,
    });
    expect(doubleKong.kind).toBe('ok');
    if (doubleKong.kind === 'ok' && doubleKong.result.mode === 'win') {
      expect(doubleKong.result.entries.map((e) => e.name)).toContain('槓上槓');
    }

    // kong=1 round-trip
    const kong1Path = buildCalculatorPath(baseNotation, { gangReplacementCount: 1 });
    expect(kong1Path).toContain('kong=1');
    expect(parseCalculatorSearchParams(kong1Path.slice('/calculator'.length)).context).toEqual({
      ...DEFAULT_CALCULATOR_CONTEXT,
      gangReplacementCount: 1,
    });
  });

  it('attaches tenpaiGrade for 13-tile tenpai hands and omits it otherwise', () => {
    const ryanmen = evaluateCalculatorNotation('123m 456p 789s 23m CC', DEFAULT_CALCULATOR_CONTEXT);
    expect(ryanmen.kind).toBe('ok');
    if (ryanmen.kind === 'ok') {
      expect(ryanmen.result.mode).toBe('waiting');
      expect(ryanmen.tenpaiGrade?.grade).toBe('strong');
      // 1m has 3 remaining copies (one is in 123m) + 4 copies of 4m = 7 live outs.
      expect(ryanmen.tenpaiGrade?.totalLiveCopies).toBe(7);
    }

    const nineGates = evaluateCalculatorNotation('1112345678999m', DEFAULT_CALCULATOR_CONTEXT);
    expect(nineGates.kind).toBe('ok');
    if (nineGates.kind === 'ok') {
      expect(nineGates.tenpaiGrade?.grade).toBe('elite');
      expect(nineGates.tenpaiGrade?.totalLiveCopies).toBe(23);
    }

    const oneShanten = evaluateCalculatorNotation(
      '123m 456p 789s 23m 9s C',
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(oneShanten.kind).toBe('ok');
    if (oneShanten.kind === 'ok') {
      expect(oneShanten.tenpaiGrade).toBeUndefined();
    }

    const winHand = evaluateCalculatorNotation(
      CALCULATOR_PRESETS[0]!.notation,
      DEFAULT_CALCULATOR_CONTEXT,
    );
    expect(winHand.kind).toBe('ok');
    if (winHand.kind === 'ok') {
      expect(winHand.tenpaiGrade).toBeUndefined();
    }
  });
});

describe('table rules in calculator links', () => {
  it('ignores malformed min/cap params and keeps an unusual cap selectable', () => {
    for (const bad of [
      'min=2&cap=0',
      'min=abc&cap=abc',
      'min=&cap=',
      'min=-1&cap=2.5',
      'cap=100',
    ]) {
      expect(parseCalculatorSearchParams(bad).context, bad).toEqual(DEFAULT_CALCULATOR_CONTEXT);
    }
    expect(parseCalculatorSearchParams('min=5&cap=7').context).toMatchObject({
      faanMin: 5,
      faanCap: 7,
    });
    expect(calculatorFaanCapOptions(10)).toEqual([null, 8, 10, 13]);
    expect(calculatorFaanCapOptions(7)).toEqual([null, 8, 10, 13, 7]);
  });

  it('grades a hand against the table minimum and explains a capped total', () => {
    const hand = '123m 456p 789s 234s CC';
    const cheap = evaluateCalculatorNotation(hand, { ...DEFAULT_CALCULATOR_CONTEXT, faanMin: 5 });
    if (cheap.kind !== 'ok' || cheap.result.mode !== 'win') throw new Error('expected a win');
    expect(cheap.result.meetsFaanMin).toBe(false);
    expect(cheap.result.winnerPoints).toBe(0);
    expect(faanLimitNote(cheap.result.faan, cheap.result.entries, 'en')).toBeNull();

    const limit = evaluateCalculatorNotation('CCC FFF BBB EEE SS', {
      ...DEFAULT_CALCULATOR_CONTEXT,
      faanCap: 10,
    });
    if (limit.kind !== 'ok' || limit.result.mode !== 'win') throw new Error('expected a win');
    expect(limit.result.faan).toBe(10);
    const raw = rawFaan(limit.result.entries);
    expect(raw).toBeGreaterThan(10);
    expect(faanLimitNote(10, limit.result.entries, 'en')).toBe(`Limit · ${raw} before cap`);
    expect(faanLimitNote(10, limit.result.entries, 'zh-HK')).toContain(String(raw));
    expect(faanLimitNote(10, limit.result.entries, 'zh-Hans')).toContain(String(raw));
  });
});

describe('opening wins', () => {
  const HAND = '123m 456p 789s 234s CC';

  it.each(OPENING_WINS)('scores $rule until another choice rules it out', ({ id, rule }) => {
    const ctx = withOpeningWin({ ...DEFAULT_CALCULATOR_CONTEXT, lastTile: true }, id);
    expect(patternsAt(buildCalculatorPath(HAND, ctx))).toContain(rule);
    expect(dropImpossibleOpeningWin({ ...ctx, extendedYaku: true }).openingWin).toBe(id);
    for (const change of [
      { selfDraw: !ctx.selfDraw },
      { seatWind: id === 'heaven' ? ('S' as const) : ('E' as const) },
      { lastTile: true },
      { robbingKong: true },
      { gangReplacementCount: 1 as const },
    ]) {
      expect(dropImpossibleOpeningWin({ ...ctx, ...change }).openingWin).toBeNull();
    }
  });

  it('ignores an unknown opening win or one the rest of the link contradicts', () => {
    for (const query of ['open=heaven&seat=S', 'open=earth', 'open=nonsense', 'open=']) {
      expect(parseCalculatorSearchParams(query).context.openingWin, query).toBeNull();
    }
  });
});

describe('buildCalculatorPathForRule', () => {
  it.each(SCORING_RULES.map(({ name }) => name))('opens an example that earns %s', (name) => {
    const link = buildCalculatorPathForRule(name);
    const earned = patternsAt(link ?? '').some((p) => p === name || p.startsWith(`${name} `));
    expect(earned, `${link}`).toBe(true);
  });

  it('has no link for a name that is not a rule', () => {
    expect(buildCalculatorPathForRule('nonsense')).toBeNull();
  });
});

describe('buildCalculatorPathFromState', () => {
  /** Follow "Open in Calculator" for the state's winner and score what it shows. */
  function openInCalculator(state: GameState) {
    const win = state.lastResult;
    if (win?.kind !== 'win') throw new Error('state has no winner');
    const link = buildCalculatorPathFromState(state, win.winner);
    const { notation, context } = parseCalculatorSearchParams(link.slice('/calculator'.length));
    const ev = evaluateCalculatorNotation(notation ?? '', context);
    if (ev.kind !== 'ok' || ev.result.mode !== 'win') throw new Error(`not a win: ${link}`);
    return { win, shown: ev.result, link };
  }

  it('shows the faan, patterns and payout the engine awarded in real matches', () => {
    let wins = 0;
    for (const preset of RULE_PRESETS) {
      const { frames } = buildReplayFixture({ seed: 5, hands: 4, rules: preset.rules });
      for (const { state, events } of frames) {
        if (!events.some((e) => e.t === 'won')) continue;
        const { win, shown, link } = openInCalculator(state);
        expect(shown.faan, link).toBe(win.faan);
        expect(shown.entries.map((e) => e.name).sort(), link).toEqual(
          win.breakdown.map((e) => e.name).sort(),
        );
        expect(shown.meetsFaanMin, link).toBe(true);
        expect(shown.winnerPoints, link).toBe(computeHandPayout(win, state.rules)[win.winner]);
        wins++;
      }
    }
    expect(wins).toBeGreaterThan(RULE_PRESETS.length);
  });

  const CHEAP = '123m 456p 789s 234s CC';
  it.each([
    { rule: '海底撈月', hand: CHEAP, selfDraw: true, wallEmpty: true },
    { rule: '搶槓', hand: CHEAP, selfDraw: false, robbingKong: true },
    { rule: '槓上開花', hand: CHEAP, selfDraw: true, kongs: 1 },
    { rule: '槓上槓', hand: CHEAP, selfDraw: true, kongs: 2 },
    { rule: '大三元', hand: 'CCC FFF BBB EEE SS', selfDraw: true, capped: true },
    {
      rule: '天糊',
      hand: CHEAP,
      selfDraw: true,
      capped: true,
      dealer: 1 as const,
      rivers: [0, 0, 0, 0],
    },
    { rule: '地糊', hand: CHEAP, selfDraw: false, capped: true, rivers: [0, 0, 1, 0] },
    { rule: '人糊', hand: CHEAP, selfDraw: true, capped: true, rivers: [0, 0, 1, 1] },
    { rule: '門風 N', hand: '123m 456p 234s NNN CC', selfDraw: true },
  ])('carries $rule', ({ rule, hand: notation, selfDraw, ...at }) => {
    const { robbingKong = false, kongs = 0, wallEmpty = false, capped = false } = at;
    const { dealer = 2, rivers = [0, 1, 0, 0] } = at;
    const parsed = parseHandNotation(notation);
    if (!parsed.ok) throw new Error(parsed.error.message);
    const hand = parsed.concealed;
    const winningTile = hand[0]!;
    const filler: Tile = { kind: 'suit', suit: 'man', rank: 9, copy: 0 };
    const played: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMax: 13 }),
      phase: 'resolved',
      dealer,
      prevailingWind: 'S',
      hands: { 0: [], 1: hand, 2: [], 3: [] },
      discards: {
        0: Array(rivers[0]).fill(filler),
        1: Array(rivers[1]).fill(filler),
        2: Array(rivers[2]).fill(filler),
        3: Array(rivers[3]).fill(filler),
      },
      wall: wallEmpty ? [] : [filler],
      gangReplacementCount: kongs,
    };
    const { faan, breakdown } = scoreHand({
      state: played,
      winner: 1,
      winningTile,
      selfDraw,
      robbingKong,
    });
    expect(breakdown.map((e) => e.name)).toContain(rule);
    expect(rawFaan(breakdown) > faan).toBe(capped);

    const { shown } = openInCalculator({
      ...played,
      lastResult: {
        kind: 'win',
        winner: 1,
        from: selfDraw ? 1 : 0,
        tile: winningTile,
        selfDraw,
        faan,
        breakdown,
      },
    });
    expect(shown.faan).toBe(faan);
    expect(shown.entries.map((e) => e.name)).toEqual(breakdown.map((e) => e.name));
  });
});

describe('situational integrity, tenpai grade parity, localized errors & meld removal', () => {
  it('keeps tenpaiGrade in parity with waitBreakdown under lastTile, kong, robbingKong, and openingWin', () => {
    // 1. Open low-faan hand under faanMin: 3 — dead without situational bonuses, strong with kong replacement.
    const openLow = '456p 789s 45s 88p [123m]';
    const baseEv = evaluateCalculatorNotation(openLow, {
      ...DEFAULT_CALCULATOR_CONTEXT,
      faanMin: 3,
    });
    expect(baseEv.kind).toBe('ok');
    if (baseEv.kind === 'ok' && baseEv.result.mode === 'waiting') {
      expect(baseEv.result.waitBreakdown.every((w) => !w.meetsFaanMin)).toBe(true);
      expect(baseEv.tenpaiGrade?.grade).toBe('dead');
    }

    const kongEv = evaluateCalculatorNotation(openLow, {
      ...DEFAULT_CALCULATOR_CONTEXT,
      faanMin: 3,
      gangReplacementCount: 1,
    });
    expect(kongEv.kind).toBe('ok');
    if (kongEv.kind === 'ok' && kongEv.result.mode === 'waiting') {
      expect(kongEv.result.waitBreakdown.every((w) => w.meetsFaanMin)).toBe(true);
      expect(kongEv.tenpaiGrade?.grade).toBe('strong');
      expect(kongEv.tenpaiGrade?.minScorableFaan).toBe(4);
      expect(kongEv.tenpaiGrade?.maxFaan).toBe(
        Math.max(...kongEv.result.waitBreakdown.map((w) => Math.max(w.ronFaan, w.tsumoFaan))),
      );
    }

    // 2. Last tile (+1) lifts open 1/2-faan hand to 3 faan under faanMin: 3 (and never triggers 天糊 on concealed).
    const openDragon = '456p 789s 45s 88p [CCC]';
    const lastEv = evaluateCalculatorNotation(openDragon, {
      ...DEFAULT_CALCULATOR_CONTEXT,
      faanMin: 3,
      lastTile: true,
    });
    expect(lastEv.kind).toBe('ok');
    if (lastEv.kind === 'ok' && lastEv.result.mode === 'waiting') {
      expect(lastEv.result.waitBreakdown.every((w) => w.meetsFaanMin)).toBe(true);
      expect(lastEv.tenpaiGrade?.grade).toBe('strong');
      expect(lastEv.tenpaiGrade?.maxFaan).toBe(3);
    }
    const closedPinfu = '123m 456p 789s 45s 88p';

    // 3. Robbing kong (+1) lifts 4-meld tanki hand from 2 faan to 3 faan on ron.
    const robEv = evaluateCalculatorNotation('[123m][456p][789s][EEE] 5m', {
      ...DEFAULT_CALCULATOR_CONTEXT,
      selfDraw: false,
      seatWind: 'S',
      prevailingWind: 'E',
      faanMin: 3,
      extendedYaku: true,
      robbingKong: true,
    });
    expect(robEv.kind).toBe('ok');
    if (robEv.kind === 'ok' && robEv.result.mode === 'waiting') {
      expect(robEv.result.waitBreakdown[0]?.ronFaan).toBe(3);
      expect(robEv.result.waitBreakdown[0]?.meetsFaanMin).toBe(true);
      expect(robEv.tenpaiGrade?.grade).toBe('playable');
      expect(robEv.tenpaiGrade?.minScorableFaan).toBe(3);
    }

    // 4. Opening blessing (天糊) lifts concealed hand above faanMin: 5.
    const heavenEv = evaluateCalculatorNotation(
      closedPinfu,
      withOpeningWin({ ...DEFAULT_CALCULATOR_CONTEXT, faanMin: 5 }, 'heaven'),
    );
    expect(heavenEv.kind).toBe('ok');
    if (heavenEv.kind === 'ok' && heavenEv.result.mode === 'waiting') {
      expect(heavenEv.result.waitBreakdown.every((w) => w.meetsFaanMin)).toBe(true);
      expect(heavenEv.tenpaiGrade?.grade).toBe('strong');
      expect(heavenEv.tenpaiGrade?.maxFaan).toBeGreaterThanOrEqual(13);
    }
  });

  it('enforces mutual exclusion across situational toggles and clears opening wins when melds exist', () => {
    const startWithHeaven = withOpeningWin(DEFAULT_CALCULATOR_CONTEXT, 'heaven');
    expect(startWithHeaven.openingWin).toBe('heaven');

    // Toggling Robbing kong turns off Self-draw, Last tile, Kong replacement, and Opening win.
    const afterRob = withRobbingKong(
      { ...startWithHeaven, lastTile: true, gangReplacementCount: 1 },
      true,
    );
    expect(afterRob).toMatchObject({
      robbingKong: true,
      selfDraw: false,
      lastTile: false,
      gangReplacementCount: 0,
      openingWin: null,
    });

    // Toggling Kong replacement turns off Last tile and Robbing kong, and enables Self-draw.
    const afterKong = withKongReplacement({ ...afterRob, lastTile: true, openingWin: 'earth' }, 1);
    expect(afterKong).toMatchObject({
      gangReplacementCount: 1,
      selfDraw: true,
      lastTile: false,
      robbingKong: false,
      openingWin: null,
    });

    // Toggling Last tile turns off Robbing kong, Kong replacement, and Opening win.
    const afterLast = withLastTile({ ...afterKong, robbingKong: true, openingWin: 'heaven' }, true);
    expect(afterLast).toMatchObject({
      lastTile: true,
      robbingKong: false,
      gangReplacementCount: 0,
      openingWin: null,
    });

    // Toggling Self-draw off clears Kong replacement; toggling Self-draw on clears Robbing kong.
    expect(withSelfDraw(afterKong, false)).toMatchObject({
      selfDraw: false,
      gangReplacementCount: 0,
    });
    expect(withSelfDraw(afterRob, true)).toMatchObject({
      selfDraw: true,
      robbingKong: false,
    });

    // Opening blessings are blocked/auto-cleared whenever the hand has melds.
    expect(withOpeningWin(DEFAULT_CALCULATOR_CONTEXT, 'heaven', true).openingWin).toBeNull();
    expect(dropImpossibleOpeningWin(startWithHeaven, true).openingWin).toBeNull();
    expect(
      parseCalculatorSearchParams('h=456p789s45s88p[123m]&open=heaven').context.openingWin,
    ).toBeNull();
  });

  it('localizes every HandNotationErrorCode across en, zh-HK, and zh-Hans with zero raw English in Chinese locales', () => {
    const allCodes: readonly HandNotationErrorCode[] = [
      'EMPTY_INPUT',
      'UNEXPECTED_TOKEN',
      'UNTERMINATED_GROUP',
      'NESTED_GROUP',
      'INVALID_HONOR_DIGIT',
      'DANGLING_DIGITS',
      'INVALID_MELD',
      'INVALID_WINNING_TILE',
      'TOO_MANY_COPIES',
    ];

    for (const code of allCodes) {
      const en = formatNotationError(code, 'en');
      const hk = formatNotationError(code, 'zh-HK');
      const hans = formatNotationError(code, 'zh-Hans');
      expect(en.length, code).toBeGreaterThan(0);
      expect(hk.length, code).toBeGreaterThan(0);
      expect(hans.length, code).toBeGreaterThan(0);
      expect(/\p{Script=Han}/u.test(hk), `zh-HK ${code}`).toBe(true);
      expect(/\p{Script=Han}/u.test(hans), `zh-Hans ${code}`).toBe(true);
      // No multi-word English sentences leak into Chinese locales.
      expect(/[a-z]{3,}\s+[a-z]{3,}/i.test(hk), `zh-HK leak ${code}: ${hk}`).toBe(false);
      expect(/[a-z]{3,}\s+[a-z]{3,}/i.test(hans), `zh-Hans leak ${code}: ${hans}`).toBe(false);
    }

    // evaluateCalculatorNotation exposes the typed error code for UI localization.
    const badCopies = evaluateCalculatorNotation('11111m', DEFAULT_CALCULATOR_CONTEXT);
    expect(badCopies.kind).toBe('error');
    if (badCopies.kind === 'error' && badCopies.reason === 'notation') {
      expect(badCopies.code).toBe('TOO_MANY_COPIES');
      expect(formatNotationError(badCopies.code, 'zh-HK')).toContain('4 隻');
      expect(formatNotationError(badCopies.code, 'zh-Hans')).toContain('4 张');
    }
  });

  it('removes melds cleanly by index and produces localized accessible remove labels', () => {
    const parsed = parseHandNotation('456p 789s 55m [123m] (9999p)');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.melds).toHaveLength(2);

    const openMeld = parsed.melds[0]!;
    const concealedGang = parsed.melds[1]!;
    expect(formatRemoveMeldLabel(openMeld, 'en')).toMatch(/^Remove meld:/);
    expect(formatRemoveMeldLabel(openMeld, 'zh-HK')).toMatch(/^移除副露：/);
    expect(formatRemoveMeldLabel(openMeld, 'zh-Hans')).toMatch(/^移除副露：/);
    expect(formatRemoveMeldLabel(concealedGang, 'en')).toMatch(/^Remove concealed gang:/);
    expect(formatRemoveMeldLabel(concealedGang, 'zh-HK')).toMatch(/^移除暗槓：/);
    expect(formatRemoveMeldLabel(concealedGang, 'zh-Hans')).toMatch(/^移除暗杠：/);

    const afterFirst = removeMeldAt(parsed.melds, 0);
    expect(afterFirst).toHaveLength(1);
    expect(formatHandNotation(parsed.concealed, afterFirst)).toBe('55m456p789s (9999p)');

    const afterBoth = removeMeldAt(afterFirst, 0);
    expect(afterBoth).toHaveLength(0);
    expect(formatHandNotation(parsed.concealed, afterBoth)).toBe('55m456p789s');

    // Out-of-bounds index leaves melds unchanged.
    expect(removeMeldAt(parsed.melds, -1)).toHaveLength(2);
    expect(removeMeldAt(parsed.melds, 5)).toHaveLength(2);
  });
});

describe('calculator accuracy regressions (discard ukeire & ambiguous wait shapes)', () => {
  it('shows exact live tile counts for less efficient discards', () => {
    const ev = evaluateCalculatorNotation('12789m377p55667sE', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind !== 'ok') return;
    expect(ev.result.mode).toBe('discard');
    if (ev.result.mode !== 'discard') return;

    const top5 = ev.result.ranked.slice(0, 5).map((r) => ({
      code: formatHandNotation([r.tile]),
      shanten: r.shanten,
      ukeire: r.ukeire,
    }));

    expect(top5[0]).toMatchObject({ shanten: 1, ukeire: 11 });
    expect(top5[1]).toMatchObject({ shanten: 1, ukeire: 11 });
    expect(
      top5
        .map((r) => r.code)
        .slice(0, 2)
        .sort(),
    ).toEqual(['3p', 'E']);
    // 6s (47 live) must outrank 1m (45 live) at shanten 2 — matching /puzzle.
    expect(top5[2]).toEqual({ code: '6s', shanten: 2, ukeire: 47 });
    expect(top5[3]).toEqual({ code: '1m', shanten: 2, ukeire: 45 });
    for (const row of ev.result.ranked) {
      expect(row.ukeire).toBeGreaterThan(0);
    }
    expect(ev.result.bestDiscardOutcome).toBeDefined();
    expect(formatHandNotation([ev.result.bestDiscardOutcome!.discardTile])).toBe(top5[0]!.code);
  });

  it('keeps genuine 0-ukeire dead discards sorted after live candidates', () => {
    // Dropping anything other than a 1m keeps four 1m in hand; dropping 2m leaves
    // 1111m + 3 complete sets (dead tanki, 0 live 1m copies).
    const ev = evaluateCalculatorNotation('1111m2m456p789sEEE', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind !== 'ok' || ev.result.mode !== 'discard') return;

    const dead2m = ev.result.ranked.find((r) => formatHandNotation([r.tile]) === '2m');
    expect(dead2m?.shanten).toBe(0);
    expect(dead2m?.ukeire).toBe(0);
    // Live candidates must appear before the dead 0-ukeire discard.
    const liveIdx = ev.result.ranked.findIndex((r) => r.ukeire > 0);
    const deadIdx = ev.result.ranked.findIndex((r) => formatHandNotation([r.tile]) === '2m');
    expect(liveIdx).toBeGreaterThanOrEqual(0);
    expect(deadIdx).toBeGreaterThan(liveIdx);
  });

  it('reports alternate valid wait-shape readings on ambiguous single-wait hands', () => {
    // 123m 456m 789m 222m 5m waits only on 5m: both kanchan (4_6 + 55 pair)
    // and tanki (456 + isolated 5_) are mathematically valid.
    const ambiguous = evaluateCalculatorNotation('123m456m789m222m5m', DEFAULT_CALCULATOR_CONTEXT);
    expect(ambiguous.kind).toBe('ok');
    if (ambiguous.kind !== 'ok' || ambiguous.result.mode !== 'waiting') return;
    expect(ambiguous.result.waitShape?.kind).toBe('kanchan');
    expect(ambiguous.result.waitShape?.alternates).toEqual(['tanki']);

    // Unambiguous single-wait hand (East wind tanki) has no alternate reading.
    const unambiguous = evaluateCalculatorNotation('123m456p789s111mE', DEFAULT_CALCULATOR_CONTEXT);
    expect(unambiguous.kind).toBe('ok');
    if (unambiguous.kind !== 'ok' || unambiguous.result.mode !== 'waiting') return;
    expect(unambiguous.result.waitShape?.kind).toBe('tanki');
    expect(unambiguous.result.waitShape?.alternates).toBeUndefined();
  });

  it('provides localized copy-failure, palette-disabled, and alternate-wait labels for all locales', () => {
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const cat = MESSAGES[locale];
      expect(cat.calcCopyFailed.length).toBeGreaterThan(0);
      expect(cat.calcCopyManualLabel.length).toBeGreaterThan(0);
      expect(cat.calcPaletteDisabledError.length).toBeGreaterThan(0);
      expect(cat.calcPaletteDisabledFull.length).toBeGreaterThan(0);
      const shape = formatWaitShapeBadge('tanki', locale);
      expect(cat.calcWaitShapeAlso(shape)).toContain(shape);
    }
    expect(MESSAGES['zh-HK'].calcPaletteDisabledError).not.toMatch(/[a-zA-Z]{4,}/);
    expect(MESSAGES['zh-Hans'].calcPaletteDisabledError).not.toMatch(/[a-zA-Z]{4,}/);
  });
});
