import {
  DEFAULT_RULES,
  type Tile as MTile,
  type Meld,
  type Seat,
  emptyState,
} from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type LobbyState, useGame } from '../state/game';
import { LobbyGlass } from '../three/table/hud/LobbyGlass';
import { SeatPiles } from '../three/table/hud/SeatPiles';
import { Modal } from './Modal';
import { Tile } from './Tile';
import { ReferenceDetailModal } from './learn/ReferenceDetailModal';
import { GameLog } from './match/GameLog';
import { GameStatusBar } from './match/GameStatusBar';
import { LobbyAccordion } from './match/LobbyAccordion';
import { MeldStrip } from './match/MeldStrip';
import { MenuSidePanel } from './match/MenuSidePanel';
import { SharedDiscardPool } from './match/SharedDiscardPool';
import { TableAnnouncer } from './match/TableAnnouncer';
import { GlassSheet } from './menu/GlassSheet';
import { LessonProgress } from './menu/LessonPicker';
import { TileRack } from './puzzle/PuzzleTable';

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
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('expo-clipboard', () => ({}));
vi.mock('../net/transport-context', () => ({ useTransport: () => ({}) }));
vi.mock('expo-linking', () => ({ createURL: () => '' }));
vi.mock('./menu/LanInviteCard', () => ({ LanHostNote: () => null }));
vi.mock('./useOrientation', () => ({ useIsLandscape: () => false }));
vi.mock('../three/table/hud/LobbyTableBackdrop', () => ({
  LobbyTableBackdrop: () => null,
  LOBBY_LANDSCAPE_FELT_BAND: 0,
  LOBBY_PORTRAIT_FELT_BAND: 0,
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useGame.getState().reset();
  useGame.getState().setSettings({ locale: 'en' });
  vi.unstubAllGlobals();
});

const show = (node: ReactNode) => act(async () => root.render(node));
const labels = (selector: string, within: ParentNode = document) =>
  Array.from(within.querySelectorAll(selector)).map((el) => el.getAttribute('aria-label'));

const suit = (rank: number, suit: 'man' | 'pin' | 'sou', copy = 0) =>
  ({ kind: 'suit', suit, rank, copy }) as MTile;
const honor = (honor: string, copy = 0) => ({ kind: 'honor', honor, copy }) as MTile;
const player = (seat: Seat, displayName: string): PublicPlayer => ({
  seat,
  playerId: `p${seat}`,
  displayName,
  isBot: false,
  connected: true,
});
const lobby = {
  players: [player(0, 'Ann'), player(1, 'Ben'), player(2, 'Cat'), player(3, 'Dan')],
} as LobbyState;

test('a tile is an image with its name, in the chosen language', async () => {
  await show(<Tile tile={suit(5, 'man')} width={24} height={32} />);
  expect(labels('[role="img"]')).toEqual(['5 man']);
  await act(async () => useGame.getState().setSettings({ locale: 'zh-HK' }));
  expect(labels('[role="img"]')).toEqual(['五萬']);
  await show(<Tile tile={suit(5, 'man')} width={24} height={32} faceDown />);
  expect(labels('[aria-label], :not([aria-hidden]) > [role]')).toEqual([]);
});

test('puzzle answers name the tile, not its code', async () => {
  await show(
    <TileRack
      kind="discard"
      tiles={[suit(5, 'man'), honor('Z')]}
      picked={null}
      optimal={new Set()}
      onPick={() => {}}
    />,
  );
  expect(labels('button, [role="button"]')).toEqual(['Discard 5 man', 'Discard Red dragon']);
});

const pool = (
  <SharedDiscardPool
    discardOrder={[
      { from: 0, tile: honor('Z') },
      { from: 2, tile: suit(5, 'man') },
    ]}
    dealer={1}
    lobby={lobby}
    seatToPosition={{ 0: 'bottom', 1: 'right', 2: 'top', 3: 'left' }}
    latestId={null}
  />
);

test('each discard says who threw it', async () => {
  useGame.getState().setDiscardSortMode('order');
  await show(pool);
  expect(labels('[role="img"][aria-label*=","]')).toEqual(['Red dragon, Ann', '5 man, Cat']);
});

test('discards sorted by player show and say whose row is whose', async () => {
  useGame.getState().setDiscardSortMode('player');
  await show(pool);
  expect(labels('[role="group"]')).toEqual([
    'Discards of Ann, North',
    'Discards of Ben, East',
    'Discards of Cat, South',
    'Discards of Dan, West',
  ]);
  const rows = Array.from(document.querySelectorAll('[role="group"]'));
  expect(rows.map((row) => row.textContent?.match(/[東南西北]/)?.[0])).toEqual([
    '北',
    '東',
    '南',
    '西',
  ]);
});

test('the 3D table is told in words, without giving away a face-down gang', async () => {
  const gang = (honorCode: string) => ({
    kind: 'gang-concealed' as const,
    tiles: [0, 1, 2, 3].map((copy) => honor(honorCode, copy)),
  });
  const state = {
    ...emptyState(DEFAULT_RULES),
    phase: 'turn' as const,
    dealer: 1 as Seat,
    discards: { 0: [suit(5, 'man'), honor('E')], 1: [], 2: [], 3: [] },
    melds: {
      0: [gang('Z')],
      1: [gang('F')],
      2: [{ kind: 'chi' as const, tiles: [suit(2, 'pin'), suit(3, 'pin'), suit(4, 'pin')] }],
      3: [],
    },
  };
  await show(<SeatPiles state={state} seat={0} lobby={lobby} />);
  const seats = () =>
    Array.from(document.querySelectorAll('section > div')).map((el) => el.textContent);
  const [you, ben, cat, dan] = seats();
  expect(you).toMatch(/^You, North.*5 man, East wind.*Red dragon/);
  expect(ben).toMatch(/^Ben, East/);
  expect(ben).not.toContain('dragon');
  expect(cat).toMatch(/^Cat, South.*2 pin, 3 pin, 4 pin/);
  expect(dan).toMatch(/^Dan, West/);
  await show(<SeatPiles state={{ ...state, phase: 'resolved' }} seat={0} lobby={lobby} />);
  expect(seats()[1]).toContain('Green dragon');
});

test('the match screen has its live regions before there is anything to say', async () => {
  await show(<TableAnnouncer />);
  const regions = Array.from(document.querySelectorAll('[aria-live]'));
  expect(regions.map((el) => [el.getAttribute('aria-live'), el.textContent])).toEqual([
    ['polite', ''],
    ['assertive', ''],
  ]);
  // Stacked, the second would be clipped away whole, and TalkBack skips what is not on the screen.
  for (const el of regions) expect(getComputedStyle(el).position).toBe('absolute');
});

test('the players pill tells what it shows', async () => {
  const pill = {
    windGlyph: '東',
    windBg: '',
    windFg: '',
    name: 'Ann',
    wallCount: 40,
    onPress: () => {},
  };
  await show(<GameStatusBar {...pill} isMyTurn />);
  const [label] = labels('[role="button"], button');
  expect(label).toContain('40');
  expect(label).toMatch(/your turn/i);
  await show(<GameStatusBar {...pill} isMyTurn={false} />);
  expect(labels('[role="button"], button')[0]).not.toMatch(/your turn/i);
});

test('the log says which tile a call took', async () => {
  useGame.setState({
    lobby,
    log: [
      { seq: 1, event: { t: 'discarded', seat: 1, tile: honor('Z') } },
      {
        seq: 2,
        event: {
          t: 'claimsResolved',
          result: { kind: 'win', seat: 2, claim: { kind: 'peng' } },
        },
      },
    ],
  });
  await show(<GameLog open onClose={() => {}} theme="glass" />);
  expect(labels('[data-testid="game-log-tile"]')).toEqual(['Red dragon', 'Red dragon']);
});

test.each([
  ['3D', LobbyGlass],
  ['classic phone', LobbyAccordion],
])('host buttons in the %s waiting room name the player and are easy to hit', async (_, Room) => {
  const nothing = () => {};
  await show(
    <Room
      rules={DEFAULT_RULES}
      lobby={lobby}
      seat={0}
      isHost
      matchCode="ABCD"
      joinInfo={null}
      onAction={nothing}
      onLeave={nothing}
      onSeatBot={nothing}
      onUnseatBot={nothing}
      onTransferHost={nothing}
      onKickSeat={nothing}
    />,
  );
  const buttons = Array.from(
    document.querySelectorAll('[data-testid^="kick-seat-"], [data-testid^="make-host-seat-"]'),
  );
  expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(
    ['Ben', 'Cat', 'Dan'].flatMap((name) => [`Make ${name} host`, `Kick ${name}`]),
  );
  for (const button of buttons) expect(getComputedStyle(button).minHeight).toBe('28px');
});

test('a hidden gang is read out once, not as four backs', async () => {
  const gang = {
    kind: 'gang-concealed',
    tiles: [0, 1, 2, 3].map((copy) => suit(5, 'man', copy)),
  } as unknown as Meld;
  await show(<MeldStrip melds={[gang]} showKindLabel={false} />);
  expect(labels('[aria-label]')).toEqual(['CONCEALED GANG']);
  expect(document.querySelectorAll('[aria-hidden="true"]')).toHaveLength(4);
});

test('the lesson progress bar says what it measures', async () => {
  await show(<LessonProgress done={0} total={12} />);
  expect(labels('[role="progressbar"]')).toEqual(['0/12 lessons']);
});

test.each([
  ['Modal', Modal],
  ['GlassSheet', GlassSheet],
] as const)('%s is one dialog, named after its title', async (_, Dialog) => {
  await show(
    <Dialog open title="Settings" onClose={() => {}}>
      text
    </Dialog>,
  );
  expect(labels('[aria-modal]')).toEqual(['Settings']);
});

test('the close-up of a tile is one dialog, named after the tile', async () => {
  await show(
    <ReferenceDetailModal face="E" faces={['E']} onSelectFace={() => {}} onClose={() => {}} />,
  );
  expect(labels('[aria-modal]')).toEqual(['East wind']);
});

test('the side menu is one dialog, named after its title', async () => {
  const go = () => {};
  await show(
    <MenuSidePanel
      open
      onClose={go}
      onOpenSettings={go}
      onOpenLog={go}
      onOpenReference={go}
      onOpenScoring={go}
      onLeave={go}
    />,
  );
  expect(labels('[aria-modal]')).toEqual(['Menu']);
});
