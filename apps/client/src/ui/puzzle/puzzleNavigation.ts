import { DRILL_CATEGORIES, type DrillCategoryId } from '@mahjong/game-logic';
import { DAILY_MODES, type DailyMode } from '../../state/puzzle-streak';

export const practiceFor = {
  'daily-discard': 'random-discard',
  'daily-waits': 'random-waits',
  'daily-claim': 'random-claim',
  'daily-score': 'practice-score',
} as const satisfies Record<DailyMode, string>;
export type Mode = DailyMode | (typeof practiceFor)[DailyMode] | 'skill-drills';
/** Paired daily and practice entries differ only in how the hand is chosen. */
export function challengeFor(mode: Mode): DailyMode | undefined {
  return DAILY_MODES.find((id) => mode === id || mode === practiceFor[id]);
}

/** Retry an unfinished challenge, then work around the four daily hands. */
export function nextDailyChallenge(
  mode: DailyMode,
  completed: readonly DailyMode[],
): DailyMode | undefined {
  const start = DAILY_MODES.indexOf(mode);
  return [...DAILY_MODES.slice(start), ...DAILY_MODES.slice(0, start)].find(
    (id) => !completed.includes(id),
  );
}

const modes: readonly Mode[] = [...DAILY_MODES, ...Object.values(practiceFor), 'skill-drills'];

type Param = string | string[] | undefined;
const first = (value: Param) => (Array.isArray(value) ? value[0] : value);

export interface PuzzleStart {
  initialMode: Mode;
  initialCategory: DrillCategoryId;
}

/** A valid explicit mode takes priority. A drill alone is a shortcut to Skill Drills. */
export function resolvePuzzleStart(mode: Param, drill: Param): PuzzleStart {
  const category = DRILL_CATEGORIES.find((c) => c.id === first(drill))?.id;
  return {
    initialMode:
      modes.find((m) => m === first(mode)) ?? (category ? 'skill-drills' : 'daily-discard'),
    initialCategory: category ?? 'wait-reading',
  };
}
