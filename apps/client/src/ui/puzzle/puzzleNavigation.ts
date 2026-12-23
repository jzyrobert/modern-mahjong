import { DRILL_CATEGORIES, type DrillCategoryId } from '@mahjong/game-logic';
import { DAILY_MODES, type DailyMode } from '../../state/puzzle-streak';

export const practiceFor = {
  'daily-discard': 'random-discard',
  'daily-waits': 'random-waits',
  'daily-claim': 'random-claim',
  'daily-score': 'practice-score',
} as const satisfies Record<DailyMode, string>;
export type Mode = DailyMode | (typeof practiceFor)[DailyMode] | 'skill-drills';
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
