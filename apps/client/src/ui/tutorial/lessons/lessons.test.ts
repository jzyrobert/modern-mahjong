import { emptyState, sameFace, startHand, waitTiles } from '@mahjong/game-logic';
import { describe, expect, test } from 'vitest';
import { LESSONS, LESSON_ORDER } from '../../../state/tutorial';
import type { Lesson } from '../types';

function openingState(lesson: Lesson) {
  const { state } = startHand(emptyState(), lesson.seed, lesson.dealer);
  return lesson.prepareState?.(state) ?? state;
}

const guarded = LESSON_ORDER.map((id) => LESSONS[id]!).flatMap((lesson) =>
  lesson.steps.flatMap(({ onlyDiscard }) => (onlyDiscard ? [{ lesson, onlyDiscard }] : [])),
);

describe('lessons that need one particular discard', () => {
  test('are the ones that go on to a rigged wait', () => {
    expect(guarded.map(({ lesson }) => lesson.id)).toEqual(['ron', 'robbing-kong', 'wait-shapes']);
  });

  test.each(guarded)(
    '$lesson.id: that discard leaves the hand waiting for one tile',
    ({ lesson, onlyDiscard }) => {
      const hand = openingState(lesson).hands[0];
      const kept = hand.filter((tile) => !sameFace(tile, onlyDiscard.tile));
      expect(kept).toHaveLength(13);
      expect(waitTiles({ hand: kept, exposedMelds: 0, allowSpecial: false })).toHaveLength(1);
    },
  );
});

test('basics: the player rolls the highest total, as the caption says', () => {
  const { dice } = openingState(LESSONS.basics!).openingRolls!;
  const totals = [0, 1, 2, 3].map((seat) => {
    const [a, b] = dice[seat as 0 | 1 | 2 | 3]!;
    return a + b;
  });
  expect(totals[0]).toBeGreaterThan(Math.max(...totals.slice(1)));
  const { body } = LESSONS.basics!.steps[0]!.caption;
  expect(body.en).toContain(`You rolled ${totals[0]},`);
  expect(body['zh-HK']).toContain(`你擲出 ${totals[0]} 點`);
  expect(body['zh-Hans']).toContain(`你掷出 ${totals[0]} 点`);
});
