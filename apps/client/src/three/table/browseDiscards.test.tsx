import type { Seat, Tile } from '@mahjong/game-logic';
import { tileId } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  BROWSE_HOLD_MS,
  BROWSE_REACH_PX,
  BROWSE_SLOP_PX,
  BROWSE_STEP_PX,
  browseStep,
  type DiscardBox,
  discardAt,
  discardForKey,
  useDiscardBrowser,
} from './browseDiscards';

vi.mock('../../ui/useDismissLayer', () => ({ isDialogOpen: () => false }));

/** jsdom has no `PointerEvent`: a mouse event with the fields the handlers read. */
function pointerEvent(type: string, init: PointerEventInit): Event {
  const { pointerId, pointerType, isPrimary, ...mouse } = init;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...mouse });
  for (const [key, value] of Object.entries({ pointerId, pointerType, isPrimary }))
    Object.defineProperty(event, key, { value });
  return event;
}

const box = (id: number, left: number, top = 100): DiscardBox => ({
  id,
  rect: { left, top, width: 20, height: 26 },
});

describe('discardAt', () => {
  const row = [box(1, 100), box(2, 122), box(3, 144)];
  test('takes the discard under the point, or the nearest one in reach', () => {
    expect(discardAt(row, 130, 110, null)).toBe(2);
    expect(discardAt(row, 90, 90, null)).toBe(1);
    expect(discardAt(row, 100 - BROWSE_REACH_PX - 1, 110, null)).toBeNull();
    expect(discardAt([], 0, 0, null)).toBeNull();
  });
  test('keeps the one shown at its edge and over empty felt', () => {
    expect(discardAt(row, 123, 110, 1)).toBe(2);
    expect(discardAt(row, 121.5, 110, 1)).toBe(1);
    expect(discardAt(row, 300, 300, 3)).toBe(3);
  });
  test('leaves a sideways discard for the one in front of it on a 320×568 screen', () => {
    // As measured. With its side, the first one's box runs down to y 178.37.
    const faces = [
      { id: 43, rect: { left: 201.81, top: 162.52, width: 19.71, height: 9.23 } },
      { id: 7, rect: { left: 199.61, top: 172.78, width: 15.08, height: 12.98 } },
      { id: 55, rect: { left: 214.58, top: 172.78, width: 15.34, height: 12.98 } },
    ];
    expect(discardAt(faces, 222.25, 179.27, 43)).toBe(55);
    expect(discardAt(faces, 207.15, 179.27, 43)).toBe(7);
    expect(discardAt(faces, 211.66, 167.13, 55)).toBe(43);
    // A finger that trembles at the edge still changes nothing.
    expect(discardAt(faces, 218, 173, 43)).toBe(43);
    expect(discardAt(faces, 218, 171.5, 55)).toBe(55);
  });
  test('chooses by the middle where two boxes overlap', () => {
    const pair = [box(1, 100), box(2, 110)];
    expect(discardAt(pair, 113, 113, null)).toBe(1);
    expect(discardAt(pair, 117, 113, null)).toBe(2);
  });
});

test('keys go through the discards from the newest and stop at both ends', () => {
  expect(discardForKey('ArrowLeft', -1, 5)).toBe(3);
  expect(discardForKey('ArrowUp', 0, 5)).toBe(0);
  expect(discardForKey('ArrowRight', -1, 5)).toBe(4);
  expect(discardForKey('ArrowDown', 2, 5)).toBe(3);
  expect(discardForKey('Home', 4, 5)).toBe(0);
  expect(discardForKey('End', 0, 5)).toBe(4);
  expect(discardForKey('h', 0, 5)).toBeNull();
  expect(discardForKey('ArrowLeft', -1, 1)).toBe(0);
  expect(discardForKey('ArrowLeft', -1, 0)).toBeNull();
});

test('the tray step is 14 px unless the oldest discard would be out of reach', () => {
  expect(browseStep(440, 28)).toBe(BROWSE_STEP_PX);
  expect(browseStep(440, 1)).toBe(BROWSE_STEP_PX);
  for (const [room, count] of [
    [440, 29],
    [440, 83],
    [60, 83],
  ] as const) {
    const step = browseStep(room, count);
    expect(step).toBeLessThan(BROWSE_STEP_PX);
    if (room > 100) expect(Math.trunc((room - 48) / step)).toBeGreaterThanOrEqual(count - 1);
    expect(step).toBeGreaterThanOrEqual(1);
  }
});

describe('useDiscardBrowser', () => {
  const tiles: Tile[] = [1, 2, 3, 4].map((rank) => ({
    kind: 'suit',
    suit: 'man',
    rank: rank as 1,
    copy: 0,
  }));
  const order = tiles.map((tile, i) => ({ tile, from: i as Seat }));
  const faces = tiles.map((t, i) => box(tileId(t), 100 + i * 40));
  const boxes = () => faces;
  const surface = { current: null };

  let root: { render(node: ReactNode): void; unmount(): void };
  let host: HTMLElement;
  const taps = vi.fn();

  const capture = vi.fn();

  function Harness({ enabled = true, discardsKey = 'a' }) {
    const browser = useDiscardBrowser({ enabled, order, discardsKey, surface, boxes });
    return (
      <>
        <button
          type="button"
          id="river"
          {...browser.river}
          onClick={(e) => {
            if (!browser.swallowClick(e)) taps();
          }}
        />
        <div id="tray" {...browser.tray}>
          <span id="name" />
        </div>
        <output data-spoken={browser.spoken}>
          {browser.discard ? order.indexOf(browser.discard) : 'newest'}
        </output>
      </>
    );
  }

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    taps.mockClear();
    capture.mockClear();
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (el: Element) => typeof root;
    };
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await render(<Harness />);
    for (const id of ['#river', '#tray'])
      el(id).setPointerCapture = (pointerId) => capture(id, pointerId);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const render = (node: ReactNode) => act(async () => root.render(node));
  const el = (id: string) => host.querySelector<HTMLElement>(id)!;
  const reading = () => el('output').textContent;
  const send = (
    type: string,
    x: number,
    at: number,
    { on = '#river', y = 110, ...init }: PointerEventInit & { on?: string; y?: number } = {},
  ) =>
    act(async () => {
      const event = pointerEvent(type, {
        isPrimary: true,
        pointerId: 1,
        pointerType: 'touch',
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: x,
        clientY: y,
        ...init,
      });
      Object.defineProperty(event, 'timeStamp', { value: at });
      el(on).dispatchEvent(event);
    });
  const click = (detail = 1) =>
    act(async () => {
      el('#river').dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    });
  const hold = () => act(async () => vi.advanceTimersByTime(BROWSE_HOLD_MS));
  const press = async (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    await act(async () => {
      el('#river').dispatchEvent(event);
    });
    return event.defaultPrevented;
  };

  test('a tap is still a tap, also when the page was too busy to see its end in time', async () => {
    await send('pointerdown', 110, 1000);
    // Slow, and it drifts a little.
    await send('pointermove', 110 + BROWSE_SLOP_PX, 1200);
    await send('pointerup', 110 + BROWSE_SLOP_PX, 1000 + BROWSE_HOLD_MS - 10);
    await click();
    expect(taps).toHaveBeenCalledTimes(1);
    expect(reading()).toBe('newest');

    await send('pointerdown', 110, 2000);
    await hold();
    await send('pointerup', 110, 2080);
    await click();
    expect(taps).toHaveBeenCalledTimes(2);
    expect(reading()).toBe('newest');
  });

  test('holding reads, sliding goes on, and letting go is not a tap', async () => {
    await send('pointerdown', 110, 1000);
    expect(reading()).toBe('newest');
    await hold();
    expect(reading()).toBe('0');
    await send('pointermove', 190, 1500);
    expect(reading()).toBe('2');
    expect(el('output').dataset.spoken).toBe('false');
    await send('pointerup', 190, 1600);
    expect(reading()).toBe('newest');
    await click();
    expect(taps).not.toHaveBeenCalled();
    await click();
    expect(taps).toHaveBeenCalledTimes(1);
  });

  test('sliding reads at once, and a screen reader can always tap', async () => {
    await send('pointerdown', 110, 1000);
    await send('pointermove', 150, 1050);
    expect(reading()).toBe('1');
    await send('pointerup', 150, 1100);
    await click(0);
    expect(taps).toHaveBeenCalledTimes(1);
  });

  test('a hold far from any discard changes nothing', async () => {
    await send('pointerdown', 600, 1000);
    await hold();
    expect(reading()).toBe('newest');
    await send('pointerup', 600, 1500);
    await click();
    expect(taps).not.toHaveBeenCalled();
  });

  test('a press on the name in the tray reads on when the name loses the pointer', async () => {
    const on = '#name';
    await send('pointerdown', 40, 1000, { on, y: 700 });
    expect(capture.mock.calls).toEqual([['#tray', 1]]);
    await hold();
    expect(reading()).toBe('3');
    await send('lostpointercapture', 40, 1450, { on, y: 700 });
    expect(reading()).toBe('3');
    await send('pointermove', 40, 1500, { on: '#tray', y: 700 - BROWSE_STEP_PX * 2 });
    expect(reading()).toBe('1');
    await send('lostpointercapture', 40, 1550, { on: '#tray', y: 700 });
    expect(reading()).toBe('newest');
  });

  test('a press that ends before it reads leaves nothing waiting', async () => {
    const mouse = { pointerType: 'mouse' };
    for (const [type, x, init] of [
      ['pointercancel', 110, {}],
      ['pointerup', 400, mouse], // Captured, so a release outside is heard.
      ['pointermove', 110, { ...mouse, buttons: 0 }],
    ] as const) {
      await send('pointerdown', 110, 1000, init === mouse ? mouse : {});
      await send(type, x, 1100, init);
      await hold();
      expect(reading()).toBe('newest');
      await click();
    }
    expect(taps).not.toHaveBeenCalled();
  });

  test.each(['pointercancel', 'lostpointercapture'])('%s ends it', async (type) => {
    await send('pointerdown', 110, 1000);
    await hold();
    expect(reading()).toBe('0');
    await send(type, 110, 1300);
    expect(reading()).toBe('newest');
    await send('pointermove', 190, 1350);
    expect(reading()).toBe('newest');
  });

  test('a second finger ends it', async () => {
    await send('pointerdown', 110, 1000);
    await hold();
    await send('pointerdown', 190, 1300, { pointerId: 2, isPrimary: false });
    expect(reading()).toBe('newest');
  });

  test('a covered tray also ends a hold that has not read yet', async () => {
    await render(<Harness key="h" />);
    await send('pointerdown', 110, 1000);
    await render(<Harness key="h" enabled={false} />);
    await render(<Harness key="h" />);
    await hold();
    await send('pointermove', 190, 1500);
    expect(reading()).toBe('newest');
  });

  test('other discards or a covered tray end it until the next press', async () => {
    for (const changed of [
      <Harness key="h" discardsKey="b" />,
      <Harness key="h" enabled={false} />,
    ]) {
      await render(<Harness key="h" />);
      await send('pointerdown', 110, 1000);
      await hold();
      expect(reading()).toBe('0');
      await render(changed);
      expect(reading()).toBe('newest');
      await send('pointermove', 190, 1300);
      expect(reading()).toBe('newest');
      await render(<Harness key="h" />);
      expect(reading()).toBe('newest');
      await send('pointerup', 190, 1400);
      await click();
      expect(taps).not.toHaveBeenCalled();
    }
    // Never starts while it is off.
    await render(<Harness key="h" enabled={false} />);
    await send('pointerdown', 110, 2000);
    await hold();
    expect(await press('ArrowLeft')).toBe(false);
    expect(reading()).toBe('newest');
  });

  test('unmounting drops the timer', async () => {
    await send('pointerdown', 110, 1000);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    const waiting = vi.getTimerCount();
    await render(null);
    expect(vi.getTimerCount()).toBeLessThan(waiting);
  });

  test('sliding up from the tray goes back through the discards', async () => {
    const at = (type: string, up: number) => send(type, 40, 1000, { on: '#tray', y: 700 - up });
    await at('pointerdown', 0);
    await at('pointermove', BROWSE_STEP_PX);
    expect(reading()).toBe('2');
    await at('pointermove', BROWSE_STEP_PX * 3);
    expect(reading()).toBe('0');
    await at('pointermove', BROWSE_STEP_PX * 30);
    expect(reading()).toBe('0');
    await at('pointermove', 2);
    expect(reading()).toBe('3');
    await at('pointerup', 2);
    expect(reading()).toBe('newest');
  });

  test('the keyboard reads aloud, and takes only its own keys', async () => {
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    try {
      expect(await press('Escape')).toBe(false);
      expect(await press('h')).toBe(false);
      expect(await press('ArrowLeft', { altKey: true })).toBe(false);
      expect(outside).toHaveBeenCalledTimes(3);
      outside.mockClear();

      expect(await press('ArrowLeft')).toBe(true);
      expect(reading()).toBe('2');
      expect(el('output').dataset.spoken).toBe('true');
      expect(await press('Home')).toBe(true);
      expect(reading()).toBe('0');
      expect(await press('Escape')).toBe(true);
      expect(reading()).toBe('newest');
      expect(outside).not.toHaveBeenCalled();

      el('#river').focus();
      await press('End');
      expect(reading()).toBe('3');
      await act(async () => el('#river').blur());
      expect(reading()).toBe('newest');
    } finally {
      window.removeEventListener('keydown', outside);
    }
  });
});
