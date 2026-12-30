import { expect, test } from 'vitest';
import { activeThumbSide, SLIDE_STEP_PX, slideTile, stepTile } from './thumbHelpers';

const playing = { portraitPhone: true, inLesson: false, handOver: false };

test('the controls are only for playing a hand on an upright phone', () => {
  expect(activeThumbSide('left', playing)).toBe('left');
  expect(activeThumbSide('right', playing)).toBe('right');
  expect(activeThumbSide('off', playing)).toBeNull();
  expect(activeThumbSide(undefined, playing)).toBeNull();
  expect(activeThumbSide('left', { ...playing, portraitPhone: false })).toBeNull();
  expect(activeThumbSide('left', { ...playing, inLesson: true })).toBeNull();
  expect(activeThumbSide('left', { ...playing, handOver: true })).toBeNull();
});

test('an arrow goes to the neighbour, and round past the ends', () => {
  const ids = [30, 10, 20];
  expect(stepTile(ids, 30, null, 1)).toBe(10);
  expect(stepTile(ids, 20, null, 1)).toBe(30);
  expect(stepTile(ids, 30, null, -1)).toBe(20);
});

test('the first arrow chooses the drawn tile, or else an end of the hand', () => {
  const ids = [30, 10, 20];
  expect(stepTile(ids, null, 10, 1)).toBe(10);
  expect(stepTile(ids, null, 10, -1)).toBe(10);
  expect(stepTile(ids, null, null, 1)).toBe(30);
  expect(stepTile(ids, null, null, -1)).toBe(20);
  // Neither the choice nor the drawn tile is in the hand any more.
  expect(stepTile(ids, 99, 98, 1)).toBe(30);
  expect(stepTile([], null, null, 1)).toBeNull();
});

test('a slide goes one tile for each step, and stops at the ends', () => {
  const ids = [30, 10, 20];
  expect(slideTile(ids, 30, SLIDE_STEP_PX - 1)).toBe(30);
  expect(slideTile(ids, 30, SLIDE_STEP_PX)).toBe(10);
  expect(slideTile(ids, 20, -2 * SLIDE_STEP_PX)).toBe(30);
  expect(slideTile(ids, 10, 500)).toBe(20);
  expect(slideTile(ids, 10, -500)).toBe(30);
  expect(slideTile(ids, 99, 0)).toBeNull();
});
