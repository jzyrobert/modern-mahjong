import { describe, expect, it } from 'vitest';
import {
  evaluateCalculatorNotation,
  parseCalculatorSearchParams,
} from '../calculator/calculatorHelpers';
import {
  buildDailyScoreQuiz,
  buildPracticeScoreQuiz,
  buildScoreQuizCalculatorPath,
  buildScoreQuizContextBadges,
  gradeScoreQuizChoice,
} from './scoreQuizHelpers';

describe('scoreQuizHelpers', () => {
  it('generates deterministic daily and practice quizzes with 4 choices containing correctFaan', () => {
    const d1 = buildDailyScoreQuiz('2026-12-23');
    const d2 = buildDailyScoreQuiz('2026-12-23');
    expect(d1.correctFaan).toBe(d2.correctFaan);
    expect(d1.featuredRule).toBe(d2.featuredRule);
    expect(d1.choices).toHaveLength(4);
    expect(d1.choices).toContain(d1.correctFaan);

    const p1 = buildPracticeScoreQuiz('2026-12-23', 1);
    const p2 = buildPracticeScoreQuiz('2026-12-23', 2);
    expect(p1.choices).toHaveLength(4);
    expect(p2.choices).toHaveLength(4);
    expect(p1.choices).toContain(p1.correctFaan);
    expect(p2.choices).toContain(p2.correctFaan);
  });

  it('grades picked faan choices accurately', () => {
    const quiz = buildDailyScoreQuiz('2026-12-23');
    expect(gradeScoreQuizChoice(quiz, quiz.correctFaan)).toEqual({
      isCorrect: true,
      pickedFaan: quiz.correctFaan,
      correctFaan: quiz.correctFaan,
    });
    const wrong = quiz.choices.find((c) => c !== quiz.correctFaan)!;
    expect(gradeScoreQuizChoice(quiz, wrong)).toEqual({
      isCorrect: false,
      pickedFaan: wrong,
      correctFaan: quiz.correctFaan,
    });
  });

  it('formats context badges across all 3 locales and builds valid calculator deep links', () => {
    const quiz = buildDailyScoreQuiz('2026-12-23');
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const badges = buildScoreQuizContextBadges(quiz, locale);
      expect(badges.length).toBeGreaterThanOrEqual(3);
      for (const b of badges) {
        expect(b.trim().length).toBeGreaterThan(0);
      }
    }

    const path = buildScoreQuizCalculatorPath(quiz);
    expect(path.startsWith('/calculator?')).toBe(true);
    const parsed = parseCalculatorSearchParams(path.slice('/calculator'.length));
    expect(parsed.notation).not.toBeNull();
    const ev = evaluateCalculatorNotation(parsed.notation!, parsed.context);
    expect(ev.kind).toBe('ok');
    if (ev.kind === 'ok') {
      expect(ev.result.mode).toBe('win');
      if (ev.result.mode === 'win') {
        expect(ev.result.faan).toBe(quiz.correctFaan);
      }
    }
  });

  it('preserves exact faan and situational bonuses across 60 seeds via /calculator deep links', () => {
    let sawSituational = false;

    for (let i = 0; i < 60; i++) {
      const quiz = buildPracticeScoreQuiz('2026-12-23', i);
      const path = buildScoreQuizCalculatorPath(quiz);

      if (quiz.lastTile) {
        expect(path).toContain('last=1');
        sawSituational = true;
      }
      if (quiz.robbingKong) {
        expect(path).toContain('rob=1');
        sawSituational = true;
      }
      if (quiz.gangReplacementCount > 0) {
        expect(path).toContain(`kong=${quiz.gangReplacementCount >= 2 ? 2 : 1}`);
        sawSituational = true;
      }

      const parsed = parseCalculatorSearchParams(path.slice('/calculator'.length));
      expect(parsed.notation).not.toBeNull();
      const ev = evaluateCalculatorNotation(parsed.notation!, parsed.context);
      expect(ev.kind, `seed ${i} (${quiz.featuredRule})`).toBe('ok');
      if (ev.kind === 'ok') {
        expect(ev.result.mode, `seed ${i} (${quiz.featuredRule})`).toBe('win');
        if (ev.result.mode === 'win') {
          const cappedFaan =
            quiz.rules.faanMax !== undefined
              ? Math.min(ev.result.faan, quiz.rules.faanMax)
              : ev.result.faan;
          expect(cappedFaan, `seed ${i} (${quiz.featuredRule})`).toBe(quiz.correctFaan);
          if (quiz.correctFaan < 13) {
            expect(ev.result.faan, `seed ${i} (${quiz.featuredRule})`).toBe(quiz.correctFaan);
          }
          expect(
            ev.result.entries.map((e) => `${e.name}:${e.faan}`),
            `seed ${i} (${quiz.featuredRule})`,
          ).toEqual(quiz.breakdown.map((e) => `${e.name}:${e.faan}`));
        }
      }
    }

    expect(sawSituational).toBe(true);
  });
});
