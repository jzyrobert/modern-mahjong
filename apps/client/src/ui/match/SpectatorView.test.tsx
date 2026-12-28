// @vitest-environment jsdom
import { emptyState, type GameState } from '@mahjong/game-logic';
import { act, Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { Scoreboard } from '../Scoreboard';
import { SpectatorView } from './SpectatorView';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web' as string);
  return {
    ...web,
    Platform: { ...web.Platform, OS: 'web' },
  };
});

vi.mock('../useOrientation', () => ({ useIsLandscape: () => false }));

vi.mock('expo-router', () => ({ router: {}, useRouter: () => ({}) }));

vi.mock('../../net/transport-context', () => ({
  useTransport: () => ({ refusal: null, reconnectNow: () => {} }),
}));

vi.mock('react-native-svg', () => ({
  default: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Path: () => null,
  Rect: () => null,
  Stop: () => null,
  Circle: () => null,
  Line: () => null,
  G: () => null,
  Text: () => null,
}));

vi.mock('react-native-safe-area-context', async () => {
  const { View } = await vi.importActual<typeof import('react-native')>(
    'react-native-web' as string,
  );
  return {
    SafeAreaView: ({ children, style }: { children?: ReactNode; style?: unknown }) => (
      <View style={style as never}>{children}</View>
    ),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});

const threeMock = vi.hoisted(() => ({
  hasWebGL2: true,
  shouldThrow: false,
}));

vi.mock('../../three/renderer', () => ({
  useRenderer: () => {
    const setting = useGame((s) => s.settings.renderer);
    return threeMock.hasWebGL2 && setting !== 'classic' ? '3d' : 'classic';
  },
}));

vi.mock('../../three/entry', () => ({
  ReplayTable3D: function MockReplayTable3D({ state }: { state: GameState }) {
    if (threeMock.shouldThrow) {
      throw new Error('WebGL context boom');
    }
    return <div data-testid="mock-replay-table-3d">{`3d-turn-${state.turn}`}</div>;
  },
}));

class RootCatcher extends Component<
  { onCatch: (err: Error) => void; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    this.props.onCatch(error);
  }

  override render(): ReactNode {
    if (this.state.error) return <div data-testid="root-crash">{this.state.error.message}</div>;
    return this.props.children;
  }
}

let root: { render(node: ReactNode): void; unmount(): void };
let host: HTMLDivElement;
let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

const initialSettings = useGame.getState().settings;

function makeState(over: Partial<GameState> = {}): GameState {
  return {
    ...emptyState(),
    phase: 'turn',
    seed: 77,
    dealer: 0,
    prevailingWind: 'E',
    turn: 0,
    ...over,
  };
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  threeMock.hasWebGL2 = true;
  threeMock.shouldThrow = false;
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => typeof root;
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  useGame.setState({
    state: null,
    you: null,
    spectatorRecentFrames: null,
    settings: { ...initialSettings, locale: 'en', renderer: 'classic' },
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  warnSpy.mockRestore();
  errorSpy.mockRestore();
  useGame.setState({
    state: null,
    you: null,
    spectatorRecentFrames: null,
    settings: initialSettings,
  });
  vi.unstubAllGlobals();
});

const click = (el: Element | null) =>
  act(async () => {
    (el as HTMLElement | null)?.click();
  });

const byTestId = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

describe('Scoreboard state prop override', () => {
  it('defaults to store state when omitted and renders overridden state/dealer when provided', async () => {
    const storeState = makeState({
      dealer: 0,
      scoreboard: { 0: 24, 1: -8, 2: -8, 3: -8 },
    });
    const overrideState = makeState({
      dealer: 2,
      scoreboard: { 0: 10, 1: -2, 2: -4, 3: -4 },
    });
    useGame.setState({ state: storeState });

    await act(async () => root.render(<Scoreboard />));
    expect(host.textContent).toContain('24');
    expect(host.textContent).not.toContain('10');

    await act(async () => root.render(<Scoreboard state={overrideState} />));
    expect(host.textContent).toContain('10');
    expect(host.textContent).toContain('-2');
    expect(host.textContent).toContain('-4');
    expect(host.textContent).not.toContain('24');

    // Dealer glyph ('東') moves to seat 2 (the third score chip) with red dealer ink.
    const eastEl = Array.from(host.querySelectorAll('*')).find(
      (el) => el.childNodes.length === 1 && el.textContent === '東',
    ) as HTMLElement | undefined;
    expect(eastEl).toBeDefined();
    expect(eastEl?.parentElement?.textContent).toContain('-4');
  });
});

describe('SpectatorView DVR Scoreboard, 3D ErrorBoundary, and touch targets', () => {
  const frame0 = makeState({
    phase: 'turn',
    dealer: 0,
    turn: 0,
    scoreboard: { 0: 12, 1: -4, 2: -4, 3: -4 },
  });
  const frame1 = makeState({
    phase: 'resolved',
    dealer: 0,
    turn: 1,
    scoreboard: { 0: 28, 1: -12, 2: -8, 3: -8 },
    lastResult: {
      kind: 'win',
      winner: 0,
      from: 1,
      selfDraw: false,
      faan: 4,
      breakdown: [],
      tile: { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
    },
  });

  it('shows frame 0 scores instead of live frame 1 when rewound in classic mode', async () => {
    useGame.setState({
      state: frame1,
      spectatorRecentFrames: [
        { seq: 1, state: frame0 },
        { seq: 2, state: frame1 },
      ],
      settings: { ...initialSettings, locale: 'en', renderer: 'classic' },
    });

    await act(async () =>
      root.render(
        <SpectatorView state={frame1} lobby={null} matchCode="ABCD" onLeave={() => {}} />,
      ),
    );

    expect(host.textContent).toContain('28');
    expect(host.textContent).toContain('-12');

    await click(byTestId('spectator-dvr-back'));
    expect(host.textContent).toContain('12');
    expect(host.textContent).toContain('-4');
    expect(host.textContent).not.toContain('28');
    expect(host.textContent).not.toContain('-12');

    await click(byTestId('spectator-dvr-forward'));
    expect(host.textContent).toContain('28');
    expect(host.textContent).toContain('-12');
  });

  it('shows frame 0 scores when rewound in 3D mode and keeps expanded 48x48 DVR step targets', async () => {
    useGame.setState({
      state: frame1,
      spectatorRecentFrames: [
        { seq: 1, state: frame0 },
        { seq: 2, state: frame1 },
      ],
      settings: { ...initialSettings, locale: 'en', renderer: '3d' },
    });

    await act(async () =>
      root.render(
        <SpectatorView state={frame1} lobby={null} matchCode="ABCD" onLeave={() => {}} />,
      ),
    );

    expect(byTestId('spectator-3d-shell')).not.toBeNull();
    expect(host.textContent).toContain('28');

    const backBtn = byTestId('spectator-dvr-back')!;
    const forwardBtn = byTestId('spectator-dvr-forward')!;
    expect([backBtn.style.width, backBtn.style.height]).toEqual(['36px', '36px']);
    expect([forwardBtn.style.width, forwardBtn.style.height]).toEqual(['36px', '36px']);

    const backHitArea = backBtn.querySelector('div') as HTMLElement;
    const forwardHitArea = forwardBtn.querySelector('div') as HTMLElement;
    expect([
      backHitArea.style.top,
      backHitArea.style.bottom,
      backHitArea.style.left,
      backHitArea.style.right,
    ]).toEqual(['-6px', '-6px', '-6px', '-6px']);
    expect([
      forwardHitArea.style.top,
      forwardHitArea.style.bottom,
      forwardHitArea.style.left,
      forwardHitArea.style.right,
    ]).toEqual(['-6px', '-6px', '-6px', '-6px']);

    await click(backHitArea);
    expect(host.textContent).toContain('12');
    expect(host.textContent).not.toContain('28');
  });

  it('degrades cleanly to classic spectator view when ReplayTable3D throws during render', async () => {
    threeMock.shouldThrow = true;
    const onRootCatch = vi.fn();
    useGame.setState({
      state: frame1,
      spectatorRecentFrames: [
        { seq: 1, state: frame0 },
        { seq: 2, state: frame1 },
      ],
      settings: { ...initialSettings, locale: 'en', renderer: '3d' },
    });

    await act(async () =>
      root.render(
        <RootCatcher onCatch={onRootCatch}>
          <SpectatorView state={frame1} lobby={null} matchCode="ABCD" onLeave={() => {}} />
        </RootCatcher>,
      ),
    );

    expect(onRootCatch).not.toHaveBeenCalled();
    expect(byTestId('root-crash')).toBeNull();
    expect(byTestId('spectator-3d-shell')).toBeNull();
    expect(byTestId('spectator-dvr-controls')).not.toBeNull();
    expect(host.textContent).toContain('28');
    expect(warnSpy).toHaveBeenCalled();
  });
});
