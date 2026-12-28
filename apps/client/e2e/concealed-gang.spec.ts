import {
  buildWall,
  type GameState,
  type Honor,
  type Meld,
  type Seat,
  type Tile,
} from '@mahjong/game-logic';
import { projectStateFor } from '@mahjong/match-session';
import type { Page } from '@playwright/test';
import { tileName } from '../src/i18n/tiles';
import { expect, test } from './_helpers';

/**
 * A concealed gang lies face down for everyone but its owner until the hand
 * ends. Online the server sends placeholders for its tiles, so drawing their
 * faces would also show a meld that isn't there.
 *
 * Seat 0 ("you") holds one of red dragons, seat 1 one of green dragons, and no
 * other tile on the table is a dragon.
 */

interface Store {
  state: GameState;
  setState: (state: GameState, you?: Seat | 'spectator') => void;
}

const MINE: Honor = 'Z';
const THEIRS: Honor = 'F';

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  portrait: { width: 390, height: 844 },
  landscape: { width: 844, height: 390 },
};

const concealedGang = (honor: Honor): Meld => ({
  kind: 'gang-concealed',
  tiles: ([0, 1, 2, 3] as const).map((copy) => ({ kind: 'honor', honor, copy })),
});

const nines = (suit: 'man' | 'pin' | 'sou', copy: 0 | 1): Tile[] =>
  ([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map((rank) => ({ kind: 'suit', suit, rank, copy }));

function inPlay(live: GameState): GameState {
  return {
    ...live,
    phase: 'turn',
    hands: { 0: nines('man', 0), 1: nines('pin', 0), 2: nines('sou', 0), 3: nines('man', 1) },
    melds: { 0: [concealedGang(MINE)], 1: [concealedGang(THEIRS)], 2: [], 3: [] },
  };
}

function wonBySeat1(live: GameState): GameState {
  const state = inPlay(live);
  return {
    ...state,
    phase: 'resolved',
    lastResult: {
      kind: 'win',
      winner: 1,
      from: 1,
      tile: state.hands[1][0]!,
      selfDraw: true,
      faan: 1,
      breakdown: [{ name: '自摸', english: 'Self-draw', faan: 1, tiles: [] }],
    },
  };
}

async function dealHand(page: Page): Promise<GameState> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
  return page.evaluate(
    () =>
      (
        globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => Store }
      ).__MAHJONG_TEST_GET_STATE__().state,
  );
}

async function show(page: Page, state: GameState, you: Seat | 'spectator' = 0): Promise<void> {
  await page.evaluate(
    ([nextState, nextYou]) => {
      (globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => Store })
        .__MAHJONG_TEST_GET_STATE__()
        .setState(nextState, nextYou);
    },
    [state, you] as const,
  );
}

const faces = (page: Page, honor: Honor) =>
  page.getByLabel(tileName({ kind: 'honor', honor, copy: 0 }, 'en'), { exact: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
  });
});

test('in a match, an opponent keeps a concealed gang hidden until the hand ends', async ({
  page,
}) => {
  const live = await dealHand(page);
  for (const [shell, size] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(size);
    await show(page, inPlay(live));
    await expect.soft(faces(page, MINE), `${shell}: your own`).toHaveCount(4);
    await expect.soft(faces(page, THEIRS), `${shell}: an opponent's`).toHaveCount(0);
    await expect.soft(page.getByTestId('tile-back'), `${shell}: backs`).not.toHaveCount(0);

    await show(page, wonBySeat1(live));
    // On the table and again in the result panel.
    await expect.soft(faces(page, THEIRS), `${shell}: hand over`).toHaveCount(8);
  }
});

test('a spectator sees no concealed gang until the hand ends', async ({ page }) => {
  const live = await dealHand(page);
  await show(page, inPlay(live), 'spectator');
  await expect(page.getByText('Stop watching')).toBeVisible();
  await expect(page.getByTestId('tile-back')).toHaveCount(8);
  await expect(faces(page, MINE)).toHaveCount(0);
  await expect(faces(page, THEIRS)).toHaveCount(0);

  await show(page, wonBySeat1(live), 'spectator');
  await expect(faces(page, MINE)).toHaveCount(4);
  await expect(faces(page, THEIRS)).toHaveCount(4);
});

test('a replay shows the concealed gangs its recording knows', async ({ page }) => {
  const live = await dealHand(page);
  const save = (id: string, joinKind: 'solo' | 'online', state: GameState) =>
    page.evaluate(([key, envelope]) => localStorage.setItem(key, envelope), [
      `mj.replay.v1.${id}`,
      JSON.stringify({
        version: 1,
        record: {
          header: {
            id,
            matchCode: 'TEST',
            joinKind,
            startedAt: 0,
            endedAt: 1000,
            durationMs: 1000,
            localSeat: 0,
            localDisplayName: 'You',
            players: { 0: null, 1: null, 2: null, 3: null },
            finalScoreboard: state.scoreboard,
            handsPlayed: 1,
            engineVersion: 'test',
            rules: state.rules,
          },
          frames: [{ seq: 0, ts: 0, state, events: [] }],
          bookmarks: [],
        },
      }),
    ] as const);
  await save('solo', 'solo', inPlay(live));
  await save('online', 'online', projectStateFor(inPlay(live), 0));
  await save('online-over', 'online', projectStateFor(wonBySeat1(live), 0));

  for (const [shell, size] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(size);
    for (const [id, theirs] of [
      ['solo', 4],
      ['online', 0],
      ['online-over', 4],
    ] as const) {
      await page.goto(`/replays/${id}`);
      await expect(page.getByTestId('replay-player')).toBeVisible();
      await expect.soft(faces(page, THEIRS), `${shell}, ${id}: an opponent's`).toHaveCount(theirs);
      await expect
        .soft(page.getByTestId('tile-back'), `${shell}, ${id}: backs`)
        .toHaveCount(4 - theirs);
    }
  }

  // Seen from seat 2, the other hands are hidden and so are their gangs.
  await page.setViewportSize(VIEWPORTS.desktop);
  await page.goto('/replays/solo');
  await page.getByLabel('POV W', { exact: true }).click();
  await expect(faces(page, THEIRS)).toHaveCount(0);
});

test('a narrow table shows all four sets per opponent and keeps concealed tiles face down', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const live = await dealHand(page);
  // Take complete faces from an ordered deck, returning the fourth copy
  // of each triplet to the far end of the wall.
  const wall = buildWall();
  const peng = (from: Seat): Meld => {
    const tiles = wall.splice(0, 4);
    wall.push(tiles.pop()!);
    return { kind: 'peng', tiles, from };
  };
  const fourSets = (from: Seat, concealed = false): Meld[] => [
    peng(from),
    peng(from),
    peng(from),
    concealed ? { kind: 'gang-concealed', tiles: wall.splice(0, 4) } : peng(from),
  ];
  const melds = { 0: [peng(1)], 1: fourSets(0), 2: fourSets(1, true), 3: fourSets(2) };
  const hands = {
    0: wall.splice(0, 11),
    1: wall.splice(0, 1),
    2: wall.splice(0, 1),
    3: wall.splice(0, 1),
  };
  await show(page, {
    ...live,
    melds,
    hands,
    deadWall: wall.splice(0, 14),
    wall,
    rules: { ...live.rules, turnTimeoutMs: 30000 },
    turnDeadlineMs: Date.now() + 25000,
  });
  const opponents = page.getByTestId('opponent-strip');
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(11);
  for (const size of [
    { width: 320, height: 568 },
    { width: 568, height: 320 },
  ]) {
    await page.setViewportSize(size);
    await expect(opponents).toHaveCount(3);
    await expect(opponents.getByTestId('tile-back')).toHaveCount(4);
    await expect
      .poll(() =>
        opponents.evaluateAll((rows) =>
          rows.map((row) => {
            const bounds = row.getBoundingClientRect();
            return Array.from(row.querySelectorAll('[data-tutorial-group]')).filter((el) => {
              const box = el.getBoundingClientRect();
              return (
                box.width > 0 &&
                box.height > 0 &&
                box.left >= bounds.left &&
                box.right <= Math.min(innerWidth, bounds.right) + 1 &&
                box.top >= Math.max(0, bounds.top) &&
                box.bottom <= bounds.bottom + 1
              );
            }).length;
          }),
        ),
      )
      .toEqual([4, 4, 4]);
    await expect(page.getByTestId('own-hand-tile').last()).toBeInViewport({ ratio: 1 });
  }
});
