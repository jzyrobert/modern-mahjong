import { describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n';
import { STEPS } from './course';
import {
  buildCourseNextStepCards,
  computeCourseFinishProgress,
  formatCourseIncompleteBody,
  formatCourseProgressHeadline,
  formatCourseRemainingLine,
  formatLearnCtaContext,
  formatNextUnfinishedLine,
} from './courseFinishHelpers';

describe('ui/learn/courseFinishHelpers', () => {
  it('computes partial and complete beginner course progress accurately', () => {
    const partial = computeCourseFinishProgress([STEPS[0]!.id, STEPS[2]!.id]);
    expect(partial.completedCount).toBe(2);
    expect(partial.totalSteps).toBe(STEPS.length);
    expect(partial.remainingCount).toBe(STEPS.length - 2);
    expect(partial.allComplete).toBe(false);
    expect(partial.firstUnfinishedIndex).toBe(1);
    expect(partial.nextUnfinishedTitle).toBe(STEPS[1]!.title);

    const allIds = STEPS.map((s) => s.id);
    const done = computeCourseFinishProgress(allIds);
    expect(done.completedCount).toBe(STEPS.length);
    expect(done.remainingCount).toBe(0);
    expect(done.pct).toBe(100);
    expect(done.allComplete).toBe(true);
    expect(done.firstUnfinishedIndex).toBe(-1);
    expect(done.nextUnfinishedTitle).toBeNull();
  });

  it('builds localized Daily Puzzle & Hand Calculator next-step cards across all 3 locales', () => {
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const t = getMessages(locale);
      const cards = buildCourseNextStepCards(t);
      expect(cards.map((c) => c.testID)).toEqual([
        'course-finish-puzzle',
        'course-finish-calculator',
      ]);
      expect(cards.map((c) => c.route)).toEqual(['/puzzle', '/calculator']);
      for (const card of cards) {
        expect(card.title.trim().length).toBeGreaterThan(0);
        expect(card.description.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('preserves exact English copy for Learn CTAs and CourseFinish strings across locales', () => {
    const en = getMessages('en');
    expect(formatLearnCtaContext(0, 12, false, en)).toBe('No Chinese needed · 12 short steps.');
    expect(formatLearnCtaContext(3, 12, true, en)).toBe('No Chinese needed · 3/12 steps done');

    expect(formatCourseProgressHeadline(3, 12, 'en')).toBe('3 of 12 steps completed');
    expect(formatCourseRemainingLine(1, 'en')).toBe('1 step left to complete');
    expect(formatCourseRemainingLine(4, 'en')).toBe('4 steps left to complete');
    expect(formatNextUnfinishedLine(1, 'Suits', 'en')).toBe('Next unfinished: Step 2 — Suits');
    expect(formatCourseIncompleteBody(3, 12, 'en')).toContain('3 of 12 steps');

    for (const locale of ['zh-HK', 'zh-Hans'] as const) {
      const t = getMessages(locale);
      expect(formatLearnCtaContext(0, 12, false, t).length).toBeGreaterThan(0);
      expect(formatLearnCtaContext(3, 12, true, t).length).toBeGreaterThan(0);
      expect(formatCourseProgressHeadline(3, 12, locale).length).toBeGreaterThan(0);
      expect(formatCourseRemainingLine(4, locale).length).toBeGreaterThan(0);
      expect(formatNextUnfinishedLine(1, 'Suits', locale).length).toBeGreaterThan(0);
      expect(formatCourseIncompleteBody(3, 12, locale).length).toBeGreaterThan(0);
    }
  });
});
