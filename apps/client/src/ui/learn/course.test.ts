import { type Copy, type Tile, isWinning, removeFirstFace, shanten } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { TILE_GUIDE } from '../../i18n/tileGuide';
import { type CourseStep, type CourseText, STEPS } from './course';
import { FAMILIES, type Face, faceTile } from './faces';

const VALID_FACES = new Set<Face>(FAMILIES.flatMap((f) => f.faces));

function facesToTiles(faces: readonly Face[]): Tile[] {
  const counts = new Map<Face, number>();
  return faces.map((face) => {
    const copy = (counts.get(face) ?? 0) as Copy;
    counts.set(face, copy + 1);
    return { ...faceTile(face), copy };
  });
}

function stepById(id: string): CourseStep {
  const step = STEPS.find((s) => s.id === id);
  if (!step) throw new Error(`Missing step: ${id}`);
  return step;
}

describe('learn course integrity', () => {
  it('has contiguous chapters, unique ids, valid faces, and valid choices', () => {
    expect(STEPS.length).toBeGreaterThan(0);

    const chapters: CourseText[] = [];
    const ids = new Set<string>();

    for (const step of STEPS) {
      if (chapters.at(-1) !== step.chapter) {
        expect(chapters).not.toContain(step.chapter);
        chapters.push(step.chapter);
      }

      expect(step.id.length).toBeGreaterThan(0);
      expect(ids.has(step.id)).toBe(false);
      ids.add(step.id);

      expect(step.title.en.trim().length).toBeGreaterThan(0);
      expect(step.body.en.trim().length).toBeGreaterThan(0);
      expect(step.question.en.trim().length).toBeGreaterThan(0);
      expect(step.groups.length).toBeGreaterThan(0);

      const faceCounts = new Map<Face, number>();
      for (const group of step.groups) {
        expect(group.length).toBeGreaterThan(0);
        for (const face of group) {
          expect(VALID_FACES.has(face)).toBe(true);
          faceCounts.set(face, (faceCounts.get(face) ?? 0) + 1);
          expect(faceCounts.get(face)!).toBeLessThanOrEqual(4);
        }
      }

      expect(step.choices.length).toBeGreaterThanOrEqual(2);
      expect(Number.isInteger(step.correct)).toBe(true);
      expect(step.correct).toBeGreaterThanOrEqual(0);
      expect(step.correct).toBeLessThan(step.choices.length);

      for (const choice of step.choices) {
        expect(choice.label.en.trim().length).toBeGreaterThan(0);
        expect(choice.feedback.en.trim().length).toBeGreaterThan(0);
        if (choice.tiles) {
          expect(choice.tiles.length).toBeGreaterThan(0);
          for (const face of choice.tiles) {
            expect(VALID_FACES.has(face)).toBe(true);
          }
        }
      }
    }
  });

  it.each(['zh-HK', 'zh-Hans'] as const)(
    'never asks for a tile by the word printed on it, in %s',
    (locale) => {
      const named = STEPS.filter(({ question, choices, correct }) => {
        const [face, ...rest] = choices[correct]!.tiles ?? [];
        if (!face || rest.length > 0 || /^[ps]/.test(face)) return false;
        return String(question[locale]).includes(TILE_GUIDE[locale].name(face));
      });
      expect(named.map(({ id }) => id)).toEqual([]);
    },
  );
});

describe('learn course mahjong engine validation', () => {
  it('validates all complete 14-tile winning hand diagrams', () => {
    for (const id of ['table-goal', 'win-ways-exhaustion', 'practice-win']) {
      const step = stepById(id);
      const hand = facesToTiles(step.groups.flat());
      expect(hand).toHaveLength(14);
      expect(isWinning({ hand })).toBe(true);
    }
  });

  it('validates the missing-tile puzzle (complete-hand-missing)', () => {
    const step = stepById('complete-hand-missing');
    const baseFaces = step.groups.flat();
    expect(baseFaces).toHaveLength(13);
    expect(shanten({ hand: facesToTiles(baseFaces) })).toBe(0);

    for (const [idx, choice] of step.choices.entries()) {
      const candidate = facesToTiles([...baseFaces, ...(choice.tiles ?? [])]);
      expect(candidate).toHaveLength(14);
      expect(isWinning({ hand: candidate })).toBe(idx === step.correct);
    }
  });

  it('validates practice-discard -> practice-win continuity and tenpai', () => {
    const discardStep = stepById('practice-discard');
    const winStep = stepById('practice-win');

    const discardFaces = discardStep.groups.flat();
    const fullHand = facesToTiles(discardFaces);
    expect(fullHand).toHaveLength(14);
    expect(isWinning({ hand: fullHand })).toBe(false);

    const bestDiscard = facesToTiles(discardStep.choices[discardStep.correct]!.tiles!);
    expect(bestDiscard).toHaveLength(1);
    const afterBest = removeFirstFace(fullHand, bestDiscard[0]!);
    expect(afterBest).toHaveLength(13);
    expect(shanten({ hand: afterBest })).toBe(0);

    for (const [idx, choice] of discardStep.choices.entries()) {
      if (idx === discardStep.correct) continue;
      const wrongTile = facesToTiles(choice.tiles!)[0]!;
      const afterWrong = removeFirstFace(fullHand, wrongTile);
      expect(shanten({ hand: afterWrong })).toBeGreaterThan(0);
    }

    const expectedWinFaces = [...discardFaces.filter((f) => f !== 'N'), 'p4'].sort();
    const actualWinFaces = [...winStep.groups.flat()].sort();
    expect(actualWinFaces).toEqual(expectedWinFaces);

    for (const winFace of ['p4', 'p7'] as const) {
      const winningHand = facesToTiles([...discardFaces.filter((f) => f !== 'N'), winFace]);
      expect(isWinning({ hand: winningHand })).toBe(true);
    }
  });
});
