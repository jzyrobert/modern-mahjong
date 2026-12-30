import { emptyState, type GameState, type Seat, tileFromId } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type LobbyState, useGame } from '../state/game';
import { PortraitSeatBadge } from '../three/table/hud/PortraitSeatBadge';
import { SeatBadge } from '../three/table/hud/SeatBadges';
import { buildDealerMarkerTexture, drawPlate } from '../three/table/textures';
import { ClaimBar } from './ClaimBar';
import { ReadyHandBadge } from './match/ReadyHandBadge';
import { WindEmblem } from './menu/WindEmblem';
import { SeatMark, tableMarks } from './tableMarks';
import { blank, stubFont } from './tileInkCanvas.testkit';
import { WinStamp } from './WinStamp';

// The whole file runs on a system without a Chinese font. The other suites
// cover the characters: jsdom has no canvas, so the font is taken at its word.
vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-svg', () => {
  const nothing = () => null;
  return Object.fromEntries(
    [
      'default',
      'Circle',
      'Defs',
      'Ellipse',
      'G',
      'Line',
      'LinearGradient',
      'Path',
      'Rect',
      'Stop',
    ].map((name) => [name, nothing]),
  );
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

const CHINESE = /\p{Script=Han}/u;

let root: DomRoot;
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  stubFont(() => blank);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useGame.getState().setSettings({ locale: 'en', terminology: 'mandarin' });
  useGame.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function read(node: ReactNode): Promise<string> {
  await act(async () => root.render(node));
  return host.textContent ?? '';
}

/** Seat 0 discards a 5 man that seat 1 can take in every way but a win. */
function everyClaim(): GameState {
  const base = emptyState();
  const hand = [17, 18, 19, 8, 12, 20, 24, 36, 48, 60, 108, 112, 116].map(tileFromId);
  return {
    ...base,
    phase: 'awaitingClaims',
    lastDiscard: { tile: tileFromId(16), from: 0 },
    hands: [base.hands[0], hand, base.hands[2], base.hands[3]],
    deadWall: [tileFromId(120)],
  };
}

test('a font with the characters keeps them', () => {
  expect(tableMarks(true)).toEqual({
    wind: { E: '東', S: '南', W: '西', N: '北' },
    dealer: '莊',
  });
});

test('English claim buttons show their words alone', async () => {
  useGame.setState({ state: everyClaim() });
  const text = await read(<ClaimBar seat={1} onAction={() => {}} />);
  expect(text).not.toMatch(CHINESE);
  for (const word of ['CHI', 'Peng', 'Gang', 'Pass']) expect(text).toContain(word);
  const names = Array.from(host.querySelectorAll('[role="button"], button'), (b) =>
    b.getAttribute('aria-label'),
  );
  expect(names).toEqual(expect.arrayContaining(['Peng', 'Gang', 'Pass']));
});

test('Chinese claim buttons keep their words, which are all they have', async () => {
  useGame.getState().setSettings({ locale: 'zh-HK', terminology: 'cantonese' });
  useGame.setState({ state: everyClaim() });
  const text = await read(<ClaimBar seat={1} onAction={() => {}} />);
  for (const word of ['上', '碰', '槓', '過']) expect(text).toContain(word);
});

test.each([
  ['with its tiles', {}, 'READY'],
  ['on one low row', { dense: true }, 'READY'],
  ['with a count', { dense: true, countOnly: true }, 'READY2'],
])('the English ready badge says so in words %s', async (_, props, shown) => {
  const waits = [tileFromId(0), tileFromId(12)];
  expect(await read(<ReadyHandBadge waits={waits} {...props} />)).toBe(shown);
  expect(host.querySelector('[data-testid="ready-hand-badge"]')?.getAttribute('aria-label')).toBe(
    'Ready hand — waiting on 2 tiles. Tap for faan preview',
  );
});

test.each([
  ['full', {}],
  ['dense', { dense: true }],
])('a %s 3D seat badge marks the wind and the dealer with letters', async (_, props) => {
  const lobby = {
    players: [
      { seat: 2 as Seat, playerId: 'p2', displayName: 'Cat', isBot: false, connected: true },
    ],
  } as LobbyState;
  await read(
    <SeatBadge
      compact={false}
      lobby={lobby}
      model={{
        seat: 2,
        position: 'top',
        seatWind: 'E',
        score: 0,
        isDealer: true,
        isActive: false,
        aboutToDraw: false,
        drawCountdown: null,
        turnCountdown: null,
        isYou: false,
      }}
      {...props}
    />,
  );
  expect(host.textContent).not.toMatch(CHINESE);
  const marks = Array.from(host.querySelectorAll('span'), (s) => s.innerHTML);
  expect(marks).toEqual(expect.arrayContaining(['E', 'D']));
  expect(host.querySelector('[aria-label="Dealer"]')?.textContent).toBe('D');
});

test('a portrait score cell is plain, and marks the wind, the dealer and the turn', async () => {
  const lobby = {
    players: [
      { seat: 2 as Seat, playerId: 'p2', displayName: 'Cat Lee', isBot: false, connected: true },
    ],
  } as LobbyState;
  const model = {
    seat: 2 as Seat,
    position: 'top' as const,
    seatWind: 'E' as const,
    score: 12,
    isDealer: true,
    isActive: true,
    aboutToDraw: false,
    drawCountdown: null,
    turnCountdown: null,
    isYou: false,
  };
  const cell = () => host.querySelector<HTMLElement>('[data-seat-badge="opponent"]')!;
  expect(await read(<PortraitSeatBadge lobby={lobby} model={model} />)).toBe('ECat LeeD12 pt');
  expect(host.querySelector('[aria-label="Dealer"]')?.textContent).toBe('D');
  expect(cell().getAttribute('aria-label')).toContain('Cat Lee');
  expect(host.querySelector('[data-seat-turn="active"]')).not.toBeNull();
  for (const rim of ['background', 'border', 'boxShadow'] as const)
    expect(cell().style[rim]).toBe('');

  // About to draw: the countdown takes the points' place under a weaker line.
  const next = { ...model, isActive: false, aboutToDraw: true, drawCountdown: 3 };
  expect(await read(<PortraitSeatBadge lobby={lobby} model={next} shortName />)).toBe(
    'ECatDdrawing in 3s',
  );
  expect(host.querySelector('[data-seat-turn="next"]')).not.toBeNull();

  // Beside a toast only the wind is left to see; the name is still read out.
  expect(await read(<PortraitSeatBadge lobby={lobby} model={model} glyphOnly />)).toBe('E');
  expect(cell().getAttribute('aria-label')).toContain('Cat Lee');
});

test.each([
  [0, 'E'],
  [1, 'S'],
  [2, 'W'],
  [3, 'N'],
] as const)('seat %i keeps its letter, on a wind tile too', async (seat, letter) => {
  expect(await read(<SeatMark seat={seat} />)).toBe(letter);
  expect(await read(<WindEmblem wind={<SeatMark seat={seat} />} />)).toBe(letter);
});

test.each([true, false])('the win stamp is drawn, not written (compact: %s)', async (compact) => {
  expect(await read(<WinStamp compact={compact} />)).toBe('');
  const stamp = host.querySelector('[data-testid="win-stamp"]')!;
  expect(stamp.getAttribute('aria-hidden')).toBe('true');
  expect(stamp.querySelector('svg')?.getAttribute('width')).toBe(compact ? '22' : '30');
  expect(stamp.querySelector('path')?.getAttribute('d')).toBeTruthy();
});

test('the 3D table is marked with letters', () => {
  const written: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'createRadialGradient') return () => ({ addColorStop: () => {} });
      if (prop === 'fillText') return (text: string) => written.push(text);
      return () => {};
    },
  }) as unknown as CanvasRenderingContext2D;
  drawPlate(ctx, 512, { prevailingWind: 'S', wallCount: null });
  // The font has been looked at, so only the marker asks for a canvas now.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  buildDealerMarkerTexture().dispose();
  expect(written).toEqual(['S', 'D']);
});
