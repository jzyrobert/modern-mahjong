import type { Locale, MessageCatalog } from '../../i18n';
import { type CourseStep, type CourseText, STEPS } from './course';

export interface CourseFinishProgress {
  completedCount: number;
  totalSteps: number;
  remainingCount: number;
  pct: number;
  allComplete: boolean;
  firstUnfinishedIndex: number;
  nextUnfinishedTitle: CourseText | null;
}

/** Summarize completion stats and first unfinished step for `CourseFinish`. */
export function computeCourseFinishProgress(
  completed: readonly string[],
  steps: readonly CourseStep[] = STEPS,
): CourseFinishProgress {
  const totalSteps = steps.length;
  const completedCount = steps.filter((s) => completed.includes(s.id)).length;
  const remainingCount = Math.max(0, totalSteps - completedCount);
  const pct = totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0;
  const allComplete = totalSteps > 0 && completedCount >= totalSteps;
  const firstUnfinishedIndex = steps.findIndex((s) => !completed.includes(s.id));
  const nextUnfinishedTitle =
    firstUnfinishedIndex >= 0 ? (steps[firstUnfinishedIndex]?.title ?? null) : null;

  return {
    completedCount,
    totalSteps,
    remainingCount,
    pct,
    allComplete,
    firstUnfinishedIndex,
    nextUnfinishedTitle,
  };
}

export interface CourseNextStepCard {
  id: 'puzzle' | 'calculator';
  testID: 'course-finish-puzzle' | 'course-finish-calculator';
  route: '/puzzle' | '/calculator';
  title: string;
  description: string;
}

/** Build the localized "What's Next" bridge cards (Daily Puzzle & Hand Calculator). */
export function buildCourseNextStepCards(
  t: Pick<
    MessageCatalog,
    'dailyPuzzle' | 'handCalculator' | 'courseNextPuzzleDesc' | 'courseNextCalculatorDesc'
  >,
): readonly CourseNextStepCard[] {
  return [
    {
      id: 'puzzle',
      testID: 'course-finish-puzzle',
      route: '/puzzle',
      title: t.dailyPuzzle,
      description: t.courseNextPuzzleDesc,
    },
    {
      id: 'calculator',
      testID: 'course-finish-calculator',
      route: '/calculator',
      title: t.handCalculator,
      description: t.courseNextCalculatorDesc,
    },
  ];
}

export function formatCourseIncompleteBody(
  completedCount: number,
  totalSteps: number,
  locale: Locale,
): string {
  if (locale === 'zh-HK') {
    return `你已完成 ${completedCount} / ${totalSteps} 個步驟。隨時可回來補完其餘步驟，或直接開始指導牌局。`;
  }
  if (locale === 'zh-Hans') {
    return `你已完成 ${completedCount} / ${totalSteps} 个步骤。随时可回来补完其余步骤，或直接开始指导牌局。`;
  }
  return `You have completed ${completedCount} of ${totalSteps} steps. Finish the remaining steps anytime, or jump straight into a guided hand.`;
}

export function formatCourseProgressHeadline(
  completedCount: number,
  totalSteps: number,
  locale: Locale,
): string {
  if (locale === 'zh-HK') return `已完成 ${completedCount} / ${totalSteps} 個步驟`;
  if (locale === 'zh-Hans') return `已完成 ${completedCount} / ${totalSteps} 个步骤`;
  return `${completedCount} of ${totalSteps} steps completed`;
}

export function formatCourseRemainingLine(remainingCount: number, locale: Locale): string {
  if (locale === 'zh-HK') return `尚餘 ${remainingCount} 個步驟`;
  if (locale === 'zh-Hans') return `还剩 ${remainingCount} 个步骤`;
  return `${remainingCount} step${remainingCount === 1 ? '' : 's'} left to complete`;
}

export function formatNextUnfinishedLine(
  stepIndex: number,
  stepTitle: string,
  locale: Locale,
): string {
  if (locale === 'zh-HK') return `下一個未完成：第 ${stepIndex + 1} 步 — ${stepTitle}`;
  if (locale === 'zh-Hans') return `下一个未完成：第 ${stepIndex + 1} 步 — ${stepTitle}`;
  return `Next unfinished: Step ${stepIndex + 1} — ${stepTitle}`;
}

export function formatLearnCtaContext(
  completedCount: number,
  totalSteps: number,
  started: boolean,
  t: Pick<MessageCatalog, 'learnCtaNoChinese' | 'learnCtaShortSteps' | 'learnCtaStepsDone'>,
): string {
  if (started) {
    return `${t.learnCtaNoChinese} · ${completedCount}/${totalSteps} ${t.learnCtaStepsDone}`;
  }
  return `${t.learnCtaNoChinese} · ${totalSteps} ${t.learnCtaShortSteps}`;
}
