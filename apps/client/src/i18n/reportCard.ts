import type { PlayerReportCard, ReportCardPillarId } from '@mahjong/game-logic';
import { formatTenpaiGradeLabel } from '../ui/match/tenpaiPreviewHelpers';
import { getMessages, type Locale } from './index';

interface ReportCardText {
  strengths: string[];
  focusAreas: string[];
  drillReason: string;
}

type Pillars = PlayerReportCard['pillars'];

/** One language's words for the report card; `waits` grades the player's tenpai hands. */
interface Words {
  comma: string;
  strength: (p: Pillars, waits: string) => Record<ReportCardPillarId, string>;
  /** `mistakes` lists the `claimMistakes`, and is empty without any. */
  focus: (p: Pillars, waits: string, mistakes: string) => Record<ReportCardPillarId, string>;
  claimMistakes: (p: Pillars['claims']) => [count: number, text: string][];
  nothingPlayed: { focus: string; drill: string };
  lowest: (p: Pillars, waits: string) => Record<ReportCardPillarId, string>;
  lowScoring: string;
  broke: Record<'broke-seven-pairs' | 'broke-flush' | 'broke-value-pairs', (n: number) => string>;
}

const ZH_HK: Words = {
  comma: '、',
  strength: ({ efficiency, claims, defense, tenpai }, waits) => ({
    efficiency: `捨牌很有效率（準確率 ${efficiency.accuracyPct}%，${efficiency.exactOptimalRatePct}% 是最佳選擇）。`,
    claims: `上碰槓取捨得宜（${claims.totalWindows} 次機會，準確率 ${claims.accuracyPct}%）。`,
    defense: `受威脅時防守沉着（低危捨牌 ${defense.safeDiscardRatePct}%，出沖 ${defense.dealInCount} 次）。`,
    tenpai: `叫糊後表現出色（${
      tenpai.wins > 0
        ? `食糊 ${tenpai.wins} 次，平均 ${tenpai.avgFaan} 番`
        : `${tenpai.handsPlayed} 局中 ${tenpai.handsReachedTenpai} 局叫糊`
    }${waits && `，多為${waits}`}）。`,
  }),
  focus: ({ efficiency, defense, tenpai }, waits, mistakes) => ({
    efficiency: `提高捨牌效率（準確率 ${efficiency.accuracyPct}%，失誤 ${efficiency.blunderCount} 次，每次捨牌平均增加 ${efficiency.avgShantenCost} 向聽）。`,
    claims: `改善上碰槓取捨：番數低時忍手，能叫到好糊才上或碰${mistakes && `（${mistakes}）`}。`,
    defense: `留意對手的威脅（低危捨牌 ${defense.safeDiscardRatePct}%，打出高危牌 ${defense.highDangerDiscardsMade} 次，出沖 ${defense.dealInCount} 次）。`,
    tenpai: `爭取有效牌更多、番數更高的叫糊（${
      tenpai.gradedTenpaiEntries === 0
        ? `${tenpai.handsPlayed} 局都未能叫糊`
        : `多為${waits}，食糊 ${tenpai.wins} 次`
    }）。`,
  }),
  claimMistakes: (claims) => [
    [claims.missedWinCount, `錯過食糊 ${claims.missedWinCount} 次`],
    [claims.overCallCount, `不必要的上碰槓 ${claims.overCallCount} 次`],
    [
      claims.missedTenpaiCount - claims.missedWinCount,
      `錯過叫糊機會 ${claims.missedTenpaiCount - claims.missedWinCount} 次`,
    ],
  ],
  nothingPlayed: {
    focus: '打完一局，或開啟一局完整的回放，便可看到分析。',
    drill: '打完一局便可得到個人分析。先練習叫糊判斷，學會看懂手牌。',
  },
  lowest: ({ efficiency, claims, defense }, waits) => ({
    efficiency: `捨牌效率是你最弱的一環（準確率 ${efficiency.accuracyPct}%，每次捨牌平均增加 ${efficiency.avgShantenCost} 向聽）。練習叫糊判斷，保留更多有效牌。`,
    claims: `上碰槓取捨是你最弱的一環（準確率 ${claims.accuracyPct}%）。練習番子取捨，分清何時該碰、何時該過。`,
    defense: `防守是你最弱的一環（受威脅時低危捨牌 ${defense.safeDiscardRatePct}%，${
      defense.highDangerDiscardsMade > 0
        ? `打出高危牌 ${defense.highDangerDiscardsMade} 次`
        : `出沖 ${defense.dealInCount} 次`
    }）。練習棄糊防守，應付明顯的威脅。`,
    tenpai: `叫糊是你最弱的一環（${waits ? `多為${waits}` : '未能叫糊'}）。練習叫糊判斷，學會看出有效牌更多的牌型。`,
  }),
  lowScoring: '叫糊時番數達不到起糊要求。練習做混一色和清一色，穩定取得番數。',
  broke: {
    'broke-seven-pairs': (n) => `有 ${n} 次捨牌拆散了七對子的對子。練習七對子決策，學會保留對子。`,
    'broke-flush': (n) => `有 ${n} 次捨牌破壞了一色牌。練習做一色牌，先打出其他花色的牌。`,
    'broke-value-pairs': (n) => `有 ${n} 次捨牌拆散了番子對子。練習番子取捨，學會保留番子。`,
  },
};

const ZH_HANS: Words = {
  comma: '、',
  strength: ({ efficiency, claims, defense, tenpai }, waits) => ({
    efficiency: `舍牌很有效率（准确率 ${efficiency.accuracyPct}%，${efficiency.exactOptimalRatePct}% 是最佳选择）。`,
    claims: `吃碰杠取舍得当（${claims.totalWindows} 次机会，准确率 ${claims.accuracyPct}%）。`,
    defense: `受威胁时防守沉着（低危舍牌 ${defense.safeDiscardRatePct}%，点炮 ${defense.dealInCount} 次）。`,
    tenpai: `听牌后表现出色（${
      tenpai.wins > 0
        ? `和牌 ${tenpai.wins} 次，平均 ${tenpai.avgFaan} 番`
        : `${tenpai.handsPlayed} 局中 ${tenpai.handsReachedTenpai} 局听牌`
    }${waits && `，多为${waits}`}）。`,
  }),
  focus: ({ efficiency, defense, tenpai }, waits, mistakes) => ({
    efficiency: `提高舍牌效率（准确率 ${efficiency.accuracyPct}%，失误 ${efficiency.blunderCount} 次，每次舍牌平均增加 ${efficiency.avgShantenCost} 向听）。`,
    claims: `改善吃碰杠取舍：番数低时先忍住，能听到好牌才吃碰${mistakes && `（${mistakes}）`}。`,
    defense: `留意对手的威胁（低危舍牌 ${defense.safeDiscardRatePct}%，打出高危牌 ${defense.highDangerDiscardsMade} 次，点炮 ${defense.dealInCount} 次）。`,
    tenpai: `争取有效牌更多、番数更高的听牌（${
      tenpai.gradedTenpaiEntries === 0
        ? `${tenpai.handsPlayed} 局都没能听牌`
        : `多为${waits}，和牌 ${tenpai.wins} 次`
    }）。`,
  }),
  claimMistakes: (claims) => [
    [claims.missedWinCount, `错过和牌 ${claims.missedWinCount} 次`],
    [claims.overCallCount, `不必要的吃碰杠 ${claims.overCallCount} 次`],
    [
      claims.missedTenpaiCount - claims.missedWinCount,
      `错过听牌机会 ${claims.missedTenpaiCount - claims.missedWinCount} 次`,
    ],
  ],
  nothingPlayed: {
    focus: '打完一局，或打开一局完整的回放，就能看到分析。',
    drill: '打完一局就能得到个人分析。先练习听牌判断，学会看懂手牌。',
  },
  lowest: ({ efficiency, claims, defense }, waits) => ({
    efficiency: `舍牌效率是你最弱的一环（准确率 ${efficiency.accuracyPct}%，每次舍牌平均增加 ${efficiency.avgShantenCost} 向听）。练习听牌判断，保留更多有效牌。`,
    claims: `吃碰杠取舍是你最弱的一环（准确率 ${claims.accuracyPct}%）。练习字牌取舍，分清何时该碰、何时该过。`,
    defense: `防守是你最弱的一环（受威胁时低危舍牌 ${defense.safeDiscardRatePct}%，${
      defense.highDangerDiscardsMade > 0
        ? `打出高危牌 ${defense.highDangerDiscardsMade} 次`
        : `点炮 ${defense.dealInCount} 次`
    }）。练习弃和防守，应对明显的威胁。`,
    tenpai: `听牌是你最弱的一环（${waits ? `多为${waits}` : '没能听牌'}）。练习听牌判断，学会看出有效牌更多的牌型。`,
  }),
  lowScoring: '听牌时番数达不到起和要求。练习做混一色和清一色，稳定取得番数。',
  broke: {
    'broke-seven-pairs': (n) => `有 ${n} 次舍牌拆散了七对子的对子。练习七对子决策，学会保留对子。`,
    'broke-flush': (n) => `有 ${n} 次舍牌破坏了一色牌。练习做一色牌，先打出其他花色的牌。`,
    'broke-value-pairs': (n) => `有 ${n} 次舍牌拆散了番牌对子。练习字牌取舍，学会保留番牌。`,
  },
};

/** The sentences of a report card: the engine's own in English, built from its numbers otherwise. */
export function reportCardText(card: PlayerReportCard, locale: Locale): ReportCardText {
  if (locale === 'en')
    return {
      strengths: card.strengths,
      focusAreas: card.focusAreas,
      drillReason: card.recommendedDrillReason,
    };
  const words = locale === 'zh-HK' ? ZH_HK : ZH_HANS;
  const { pillars, recommendedDrillCause: cause } = card;
  const { avgTenpaiGrade } = pillars.tenpai;
  const waits = avgTenpaiGrade ? formatTenpaiGradeLabel(avgTenpaiGrade, getMessages(locale)) : '';
  const mistakes = words
    .claimMistakes(pillars.claims)
    .flatMap(([count, text]) => (count > 0 ? [text] : []))
    .join(words.comma);
  const strength = words.strength(pillars, waits);
  const focus = words.focus(pillars, waits, mistakes);
  let drillReason: string;
  switch (cause.kind) {
    case 'nothing-played':
      drillReason = words.nothingPlayed.drill;
      break;
    case 'low-scoring-tenpai':
      drillReason = words.lowScoring;
      break;
    case 'lowest-pillar':
      drillReason = words.lowest(pillars, waits)[cause.pillar];
      break;
    default:
      drillReason = words.broke[cause.kind](cause.discards);
  }
  return {
    strengths: card.strengthPillars.map((id) => strength[id]),
    focusAreas:
      cause.kind === 'nothing-played'
        ? [words.nothingPlayed.focus]
        : card.focusPillars.map((id) => focus[id]),
    drillReason,
  };
}
