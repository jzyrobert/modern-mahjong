import {
  analyzeOpeningHand,
  type GameState,
  getTurnCoachingHint,
  type Seat,
  seatWindFor,
  type TenpaiQualityGrade,
  type TurnCoachingHint,
  type YakuTarget,
  type YakuTargetId,
} from '@mahjong/game-logic';
import type { Locale, MessageCatalog } from '../../i18n';
import { formatOpeningPlan } from './coachingCopy';
import { formatTenpaiGradeLabel } from './tenpaiPreviewHelpers';

export interface PracticeHintGate {
  enabled: boolean;
  isSolo: boolean;
  tutorialActive: boolean;
  state: GameState | null;
  seat: Seat | null;
}

/**
 * Practice coaching hints are strictly opt-in AND strictly solo-only:
 * never shown in online/LAN multiplayer, never shown during scripted
 * tutorials, and only shown during the human player's active post-draw turn.
 */
export function shouldShowPracticeHint({
  enabled,
  isSolo,
  tutorialActive,
  state,
  seat,
}: PracticeHintGate): boolean {
  if (!enabled || !isSolo || tutorialActive) return false;
  if (!state || seat === null) return false;
  if (state.phase !== 'turn' || state.turn !== seat || !state.hasDrawn) return false;
  return state.hands[seat].length > 0;
}

/** Compute the live coaching hint for the solo player's current turn. */
export function buildPracticeHint(state: GameState, seat: Seat): TurnCoachingHint {
  return getTurnCoachingHint(state, seat);
}

/** The game plan for a fresh hand, until the player discards or claims. `null` once it is ready. */
export function buildOpeningPlanLine(
  state: GameState,
  { seat, kind }: Pick<TurnCoachingHint, 'seat' | 'kind'>,
  locale: Locale,
): string | null {
  if (kind !== 'discard') return null;
  if (state.discards[seat].length > 0 || state.melds[seat].length > 0) return null;
  const plan = analyzeOpeningHand(state.hands[seat], {
    rules: state.rules,
    seatWind: seatWindFor(state.dealer, seat),
    roundWind: state.prevailingWind,
  });
  return formatOpeningPlan(plan, state.rules, locale);
}

const YAKU_TARGET_NAMES: Record<'zh-HK' | 'zh-Hans', Record<YakuTargetId, string>> = {
  'zh-HK': {
    'full-flush': '清一色',
    'half-flush': '混一色',
    'all-triplets': '對對糊',
    'all-sequences': '平糊',
    'seven-pairs': '七對子',
    'thirteen-orphans': '十三幺',
    yakuhai: '番子',
    'mixed-outside': '全帶么',
    'pure-straight': '一條龍',
    'three-concealed-triplets': '三暗刻',
  },
  'zh-Hans': {
    'full-flush': '清一色',
    'half-flush': '混一色',
    'all-triplets': '对对和',
    'all-sequences': '平和',
    'seven-pairs': '七对子',
    'thirteen-orphans': '十三幺',
    yakuhai: '字牌',
    'mixed-outside': '全带幺',
    'pure-straight': '一条龙',
    'three-concealed-triplets': '三暗刻',
  },
};

/**
 * Format the top 1–2 realistic HK yaku targets from `TurnCoachingHint.yakuTargets`
 * in the active display locale (`en`, `zh-HK`, `zh-Hans`).
 */
export function formatYakuTargets(
  targets: readonly YakuTarget[] | undefined,
  locale: Locale,
  maxCount = 2,
): string[] {
  if (!targets || targets.length === 0 || maxCount <= 0) return [];
  return targets.slice(0, maxCount).map((target) => {
    if (locale === 'en') {
      return `${target.nameZh} ${target.nameEn} (${target.targetFaan} faan · ${target.progressPct}%)`;
    }
    const name = YAKU_TARGET_NAMES[locale][target.id] ?? target.nameZh;
    return `${name}（${target.targetFaan} 番 · ${target.progressPct}%）`;
  });
}

/**
 * Format a compact inline Tenpai Quality chip for `CoachingHintBar` when
 * `hint.tenpaiGrade` is present. The adjacent badge already counts unseen copies.
 */
export function formatCoachingTenpaiGrade(
  grade: TenpaiQualityGrade | undefined,
  t: MessageCatalog,
): string | null {
  if (!grade) return null;
  if (grade.totalLiveCopies > 0 && !grade.scorableLiveCopies) return t.calcBelowMinFaan;
  return formatTenpaiGradeLabel(grade.grade, t);
}
