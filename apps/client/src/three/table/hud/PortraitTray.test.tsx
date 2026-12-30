import type { Tile } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../../state/game';
import { SortSegment } from './ActionRow';
import { DrawPill } from './HandRail';
import { TableChip, type TableChipProps } from './TableChip';
import { TurnChip, type TurnChipProps } from './TurnChip';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
// Its own build pulls in the native `react-native`, which Node cannot parse.
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native-svg', () => {
  const nothing = () => null;
  const names = ['default', 'Circle', 'Defs', 'Ellipse', 'G', 'Line', 'LinearGradient', 'Path'];
  return Object.fromEntries([...names, 'Rect', 'Stop'].map((name) => [name, nothing]));
});
vi.mock('../../../ui/tutorial/TargetRegistry', () => ({
  TutorialTarget: ({ id, children }: { id: string; children?: ReactNode }) => (
    <div data-tutorial-target={id}>{children}</div>
  ),
}));

const GOLD = 'rgb(216, 168, 90)';
const TILE: Tile = { kind: 'suit', suit: 'man', rank: 5, copy: 0 };

let root: { render(node: ReactNode): void; unmount(): void };
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (el: Element) => typeof root;
  };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useGame.getState().setSettings({ locale: 'en' });
  vi.unstubAllGlobals();
});

const render = (node: ReactNode) => act(async () => root.render(node));
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const turn = async (props: Partial<TurnChipProps>) => {
  await render(
    <TurnChip
      size="tray"
      isMyTurn
      needsDraw
      turnCountdown={null}
      activeName="Cat Lee"
      activeColour="#123456"
      claimsOpen={false}
      {...props}
    />,
  );
  return find('turn-chip');
};

test('the turn is a gold button only while it draws', async () => {
  const onDraw = vi.fn();
  const button = await turn({ onDraw, turnCountdown: 12 });
  expect(button.tagName).toBe('BUTTON');
  expect(button.textContent).toBe('Your turn · draw 12s');
  expect(button.getAttribute('aria-label')).toBe('Your turn · draw · 12s');
  expect(button.style.background).toBe(GOLD);
  expect(button.style.boxShadow).toBe('');
  expect(Number.parseFloat(button.style.minHeight)).toBeGreaterThanOrEqual(44);
  await act(async () => button.click());
  expect(onDraw).toHaveBeenCalledTimes(1);

  for (const props of [
    { turnCountdown: 12 }, // Draw is with the one-thumb controls.
    { needsDraw: false, onDraw },
    { isMyTurn: false, onDraw },
    { claimsOpen: true, isMyTurn: false, onDraw },
  ]) {
    const status = await turn(props);
    expect(status.tagName).toBe('DIV');
    for (const paint of ['background', 'border', 'boxShadow'] as const)
      expect(status.style[paint]).toBe('');
    expect(host.innerHTML).not.toContain(GOLD);
  }
});

test('a status names whose move it is, with the time on its own line or beside it', async () => {
  let status = await turn({ needsDraw: false, turnCountdown: 7 });
  expect(status.textContent).toBe('Your turn · discard 7s');
  expect(status.getAttribute('aria-label')).toBe('Your turn, 7 seconds left');
  const time = () =>
    Array.from(host.querySelectorAll('span')).find((el) => el.textContent === '7s')!;
  expect(time().style.display).toBe('block');
  expect(time().style.fontVariantNumeric).toBe('tabular-nums');

  // Under a ready-hand badge there are two lines for all of it.
  await turn({ needsDraw: false, turnCountdown: 7, low: true });
  expect(time().style.display).toBe('');
  expect(time().parentElement!.textContent).toBe('Your turn · discard 7s');

  status = await turn({ isMyTurn: false });
  expect(status.textContent?.trim()).toBe("Cat Lee's turn");
  expect(status.innerHTML).toContain('rgb(18, 52, 86)');
  expect(host.querySelector('[data-tutorial-target="turn-countdown"]')).toBeNull();
});

test('Draw beside the zoomed river is the same button under its own name', async () => {
  const onDraw = vi.fn();
  await render(<DrawPill tray onDraw={onDraw} turnCountdown={9} />);
  const button = find('wall-draw-next');
  expect(button.getAttribute('aria-label')).toBe('Draw next tile · 9s');
  expect(button.textContent).toBe('Draw 9s');
  expect(button.style.background).toBe(GOLD);
  await act(async () => button.click());
  expect(onDraw).toHaveBeenCalledTimes(1);
});

const chip = async (props: Partial<TableChipProps> = {}) => {
  await render(
    <TableChip
      lastDiscard={{ tile: TILE, from: 1 }}
      lastDiscardName="Cat Lee"
      lastDiscardColour="#123456"
      lastDiscardIsYou={false}
      dealerName="Dan"
      dealerIsYou={false}
      prevailingWind="E"
      {...props}
    />,
  );
  return find('table-chip');
};

test('the last discard is a readable tile beside who threw it and what it is', async () => {
  const cell = await chip();
  const label = cell.getAttribute('aria-label')!;
  expect(label).toMatch(/^Cat Lee discarded ./);
  // The tile is a picture of the words beside it, so it is not read out again.
  const tile = find('table-chip-tile');
  const hidden = tile.closest('[aria-hidden="true"]');
  expect(hidden).not.toBeNull();
  expect(hidden!.contains(find('table-chip-text'))).toBe(false);
  const body = tile.firstElementChild as HTMLElement;
  expect([body.style.width, body.style.height]).toEqual(['38px', '52px']);
  const [who, what] = Array.from(find('table-chip-text').children) as HTMLElement[];
  expect(`${who!.textContent} ${what!.textContent}`).toBe(label);
  for (const line of [who!, what!]) expect(line.style.textTransform).toBe('');
  for (const paint of ['background', 'border', 'boxShadow'] as const)
    expect(cell.style[paint]).toBe('');

  expect((await chip({ lastDiscardIsYou: true })).getAttribute('aria-label')).toMatch(
    /^You discarded /,
  );
});

test('the dot between the words goes with the space where the line breaks', async () => {
  for (const props of [{ needsDraw: false }, { onDraw: vi.fn() }]) {
    const chip = await turn(props);
    expect(chip.textContent).toMatch(/^Your turn · (draw|discard)/);
    // Out of the line, so only the space is between the words.
    const dot = find('turn-dot');
    expect(dot.textContent).toBe(' ');
    expect((dot.previousElementSibling as HTMLElement).style.position).toBe('absolute');
  }
  await turn({ isMyTurn: false, activeName: 'Cat · Lee' });
  expect(find('turn-dot')).toBeNull();
});

test('arrows beside the tile tell that there are earlier discards to read', async () => {
  const cell = await chip();
  expect(find('table-chip-browse').style.visibility).toBe('hidden');
  expect(cell.style.pointerEvents).toBe('none');
  const nothing = () => {};
  await chip({
    browse: {
      onPointerDown: nothing,
      onPointerMove: nothing,
      onPointerUp: nothing,
      onPointerCancel: nothing,
      onLostPointerCapture: nothing,
      onContextMenu: nothing,
    },
  });
  expect(find('table-chip-browse').style.visibility).toBe('visible');
  expect(cell.style.pointerEvents).toBe('auto');
});

test.each([
  ['en', /^Dan opens · 東 round$/],
  ['zh-HK', /^Dan做莊 · 東風圈$/],
  ['zh-Hans', /^Dan坐庄 · 东风圈$/],
] as const)(
  'before the first discard it tells the dealer and the round (%s)',
  async (locale, label) => {
    useGame.getState().setSettings({ locale });
    const cell = await chip({ lastDiscard: null });
    expect(cell.getAttribute('aria-label')).toMatch(label);
    expect(find('table-chip-tile')).toBeNull();
  },
);

test('the quiet sort control keeps full targets and no gold', async () => {
  const onChange = vi.fn();
  await render(<SortSegment quiet compact mode="suit" onChange={onChange} />);
  const buttons = Array.from(host.querySelectorAll('button'));
  expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  for (const b of buttons) {
    expect(b.style.minHeight).toBe('44px');
    expect(b.style.minWidth).toBe('44px');
  }
  // The class fills the others when they are touched.
  expect(buttons.map((b) => b.style.background !== '')).toEqual([true, false, false]);
  expect(host.innerHTML).not.toContain(GOLD);
  await act(async () => buttons[1]!.click());
  expect(onChange).toHaveBeenCalledWith('num');
});
