import { type Tile, tileId } from '@mahjong/game-logic';
import { act, type ComponentProps, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { THUMB_MESSAGES } from '../../i18n/thumb';
import { tileName } from '../../i18n/tiles';
import { useGame } from '../../state/game';
import { ThumbControls } from './ThumbControls';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-svg', () => {
  const nothing = () => null;
  const names = ['default', 'Circle', 'Defs', 'Ellipse', 'G', 'Line', 'LinearGradient', 'Path'];
  return Object.fromEntries([...names, 'Rect', 'Stop'].map((name) => [name, nothing]));
});

const man = (rank: number) => ({ kind: 'suit', suit: 'man', rank, copy: 0 }) as Tile;
const HAND = [man(3), man(1), man(2)];
const [first, second, last] = HAND.map(tileId) as [number, number, number];

type Props = ComponentProps<typeof ThumbControls>;
let root: { render(node: ReactNode): void; unmount(): void };
let host: HTMLElement;
let props: Props;

/** Keeps the choice, as the match does. */
function Controls(given: Props) {
  const [selected, setSelected] = useState(given.selectedTileId);
  return (
    <ThumbControls
      {...given}
      selectedTileId={selected}
      onSelect={(id) => {
        given.onSelect(id);
        setSelected(id);
      }}
    />
  );
}

const render = (change: Partial<Props> = {}) => {
  props = { ...props, ...change };
  return act(async () => root.render(<Controls {...props} />));
};
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="thumb-${id}"]`);
const click = (id: string) => act(async () => find(id)!.click());
let clock = 1000;
/** One touch event at `x`, with a finger on the previous arrow. */
const touch = (type: 'touchstart' | 'touchmove' | 'touchend', x: number) =>
  act(async () => {
    const target = find('previous')!;
    const finger = { identifier: 0, pageX: x, pageY: 20, clientX: x, clientY: 20, target };
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
      changedTouches: [finger],
      touches: type === 'touchend' ? [] : [finger],
    });
    clock += 16;
    Object.defineProperty(event, 'timeStamp', { value: clock });
    target.dispatchEvent(event);
    return event;
  });
const order = () =>
  Array.from(host.querySelectorAll('[role="button"], button'), (el) =>
    el.getAttribute('data-testid'),
  );

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useGame.getState().reset();
  useGame.getState().setSettings({ locale: 'en' });
  props = {
    side: 'right',
    tiles: HAND,
    drawnTileId: null,
    selectedTileId: null,
    turnKey: {},
    canDraw: false,
    canDiscard: true,
    onDraw: vi.fn(),
    onSelect: vi.fn(),
    onDiscard: vi.fn(),
    sortMode: 'suit',
    onSortModeChange: vi.fn(),
    menuOpen: false,
    onOpenMenu: vi.fn(),
  };
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => typeof root;
  };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test('nothing is chosen, or can be discarded, before the player chooses', async () => {
  await render({ drawnTileId: last });
  expect(find('chosen')!.textContent).toBe('');
  expect(find('discard')!.getAttribute('aria-label')).toBe(THUMB_MESSAGES.en.chooseFirst);
  await click('discard');
  expect(props.onDiscard).not.toHaveBeenCalled();
  expect(props.onSelect).not.toHaveBeenCalled();
});

test('the arrows go through the hand as shown, and Discard sends the chosen tile once', async () => {
  await render();
  for (const id of [first, second, last, first]) {
    await click('next');
    expect(props.onSelect).toHaveBeenLastCalledWith(id);
  }
  await click('previous');
  expect(props.onSelect).toHaveBeenLastCalledWith(last);
  const name = tileName(HAND[2]!, 'en');
  expect(find('discard')!.getAttribute('aria-label')).toBe(THUMB_MESSAGES.en.discardTile(name));
  expect(find('chosen')!.textContent).toBe(THUMB_MESSAGES.en.chosen(name));
  await click('discard');
  await click('discard');
  expect(vi.mocked(props.onDiscard).mock.calls).toEqual([[HAND[2]]]);
  // The next message from the game allows another.
  await render({ turnKey: {} });
  await click('discard');
  expect(props.onDiscard).toHaveBeenCalledTimes(2);
});

test('the first arrow chooses the drawn tile', async () => {
  await render({ drawnTileId: second });
  await click('previous');
  expect(props.onSelect).toHaveBeenLastCalledWith(second);
});

test.each([[[72]], [[30, 72]], [[6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72]]])(
  'a slide goes by its distance, however many moves it comes in: %j',
  async (moves) => {
    const tiles = [1, 2, 3, 4, 5, 6, 7].map(man);
    await render({ tiles, selectedTileId: null, drawnTileId: tileId(tiles[1]!) });
    await touch('touchstart', 20);
    // The browser must not make a fling of it, which would take the next tap.
    for (const x of moves) expect((await touch('touchmove', 20 + x)).defaultPrevented).toBe(true);
    expect((await touch('touchend', 92)).defaultPrevented).toBe(true);
    expect(props.onSelect).toHaveBeenLastCalledWith(tileId(tiles[4]!));
    expect(props.onDiscard).not.toHaveBeenCalled();

    // The next tap is a tap again: the browser may make a click of it.
    await touch('touchstart', 20);
    expect((await touch('touchend', 20)).defaultPrevented).toBe(false);
    await act(async () => {
      find('previous')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(props.onSelect).toHaveBeenLastCalledWith(tileId(tiles[3]!));
  },
);

test('the arrows wait for the drawn tile to come into the hand', async () => {
  const isOff = () =>
    ['previous', 'next'].map((id) => [
      find(id)!.getAttribute('aria-disabled') === 'true',
      Number(find(id)!.style.opacity) < 1,
    ]);
  const off = [true, true];
  const on = [false, false];
  const waiting = { tiles: [HAND[0]!, HAND[2]!], drawnTileId: second, drawArriving: true };
  await render(waiting);
  expect(isOff()).toEqual([off, off]);
  await click('previous');
  await click('next');
  await click('discard');
  // Nor does a slide start, or go on once the tile is there.
  await touch('touchstart', 20);
  await touch('touchmove', 92);
  await render({ tiles: HAND, drawArriving: false });
  await touch('touchmove', 140);
  await touch('touchend', 140);
  expect(props.onSelect).not.toHaveBeenCalled();
  expect(props.onDiscard).not.toHaveBeenCalled();

  expect(isOff()).toEqual([on, on]);
  await click('previous');
  expect(vi.mocked(props.onSelect).mock.calls).toEqual([[second]]);
  // With a tile chosen there is nothing to wait for.
  await render({ drawArriving: true });
  expect(isOff()).toEqual([on, on]);
  await click('next');
  expect(props.onSelect).toHaveBeenLastCalledWith(last);
});

test('a drawn tile that a kong took away does not hold up the arrows', async () => {
  await render({ drawnTileId: tileId(man(9)) });
  await click('previous');
  expect(props.onSelect).toHaveBeenLastCalledWith(last);
  await click('next');
  expect(props.onSelect).toHaveBeenLastCalledWith(first);
});

test('the keyboard goes from Draw to the next arrow once that is ready', async () => {
  const draw = async () => {
    await render({ canDraw: true, canDiscard: false, drawArriving: false, turnKey: {} });
    await act(async () => find('draw')!.focus());
    expect(document.activeElement).toBe(find('draw'));
    await click('draw');
    await render({ canDraw: false, canDiscard: true, drawArriving: true, turnKey: {} });
    expect(document.activeElement).toBe(document.body);
  };
  await draw();
  await render({ drawArriving: false });
  expect(document.activeElement).toBe(find('next'));

  // The turn ran out first: the next one must not take the focus.
  await draw();
  await render({ canDiscard: false, drawArriving: false });
  await render({ canDiscard: true });
  expect(document.activeElement).toBe(document.body);
});

test('Draw is sent once, and leaves the arrows where it was', async () => {
  await render({ canDraw: true, canDiscard: false });
  expect(find('discard')).toBeNull();
  await click('draw');
  await click('draw');
  expect(props.onDraw).toHaveBeenCalledTimes(1);
  await render({ canDraw: false, canDiscard: true, turnKey: {} });
  expect(find('draw')).toBeNull();
  expect(order().at(-1)).toBe('thumb-next');
  expect(props.onDiscard).not.toHaveBeenCalled();
});

test('the arrows are at the edge on either side, and point the way they go', async () => {
  await render();
  expect(order()).toEqual(
    ['sort', 'menu', 'discard', 'previous', 'next'].map((id) => `thumb-${id}`),
  );
  await render({ side: 'left' });
  expect(order()).toEqual(
    ['previous', 'next', 'discard', 'menu', 'sort'].map((id) => `thumb-${id}`),
  );
});

test('every control takes touches in a footer that lets them through', async () => {
  const touchable = () =>
    Array.from(host.querySelectorAll<HTMLElement>('[role="button"], button'), (el) => [
      el.getAttribute('data-testid'),
      el.style.pointerEvents,
    ]);
  await render();
  expect(touchable()).toHaveLength(5);
  expect(touchable().filter(([, events]) => events !== 'auto')).toEqual([]);
  // A slide may begin between the arrows, but the empty areas stay open.
  expect(find('next')!.parentElement!.style.pointerEvents).toBe('auto');
  expect(find('controls')!.style.pointerEvents).not.toBe('auto');
  expect(find('discard')!.parentElement!.style.pointerEvents).not.toBe('auto');
  await render({ canDraw: true, canDiscard: false });
  expect(find('draw')!.style.pointerEvents).toBe('auto');
});

test('the menu and the order of the hand stay in reach between turns', async () => {
  await render({ canDiscard: false, idle: <span data-testid="thumb-idle" /> });
  expect(find('idle')).not.toBeNull();
  expect(order()).toEqual(['thumb-sort', 'thumb-menu']);
  await click('menu');
  expect(props.onOpenMenu).toHaveBeenCalledTimes(1);
  await click('sort');
  expect(props.onSortModeChange).toHaveBeenLastCalledWith('num');
  await render({ sortMode: 'manual' });
  await click('sort');
  expect(props.onSortModeChange).toHaveBeenLastCalledWith('suit');
});
