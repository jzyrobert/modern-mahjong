import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDismissLayer } from '../useDismissLayer';
import { MatchModals } from './MatchModals';

vi.mock('react-native', () => ({
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web' },
}));
vi.mock('../../three/renderer', () => ({ resolveRenderer: () => 'classic' }));

function makeSheetStub(id: string, trackLayer = false) {
  if (!trackLayer) {
    return ({ open }: { open: boolean; onClose: () => void }) => (
      <div data-testid={id} data-open={String(open)} />
    );
  }
  return ({ open, onClose }: { open: boolean; onClose: () => void }) => {
    useDismissLayer(open, onClose);
    return <div data-testid={id} data-open={String(open)} />;
  };
}

vi.mock('./MenuSheet', () => ({ MenuSheet: makeSheetStub('sheet-menu', true) }));
vi.mock('./MenuSidePanel', () => ({ MenuSidePanel: makeSheetStub('sheet-menu-side', true) }));
vi.mock('./SettingsPanel', () => ({ SettingsPanel: makeSheetStub('sheet-settings', true) }));
vi.mock('./GameLog', () => ({ GameLog: makeSheetStub('sheet-log', true) }));
vi.mock('./TileReferenceSheet', () => ({
  TileReferenceSheet: makeSheetStub('sheet-reference', true),
}));
vi.mock('./ScoringRulesSheet', () => ({
  ScoringRulesSheet: makeSheetStub('sheet-scoring', true),
}));
vi.mock('./PlayersSheet', () => ({ PlayersSheet: makeSheetStub('sheet-players', true) }));
vi.mock('./ShortcutsModal', () => ({
  ShortcutsModal: makeSheetStub('sheet-shortcuts', true),
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('MatchModals', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const renderModals = async (
    overrides: Partial<{
      menuOpen: boolean;
      setMenuOpen: (open: boolean) => void;
      settingsOpen: boolean;
      setSettingsOpen: (open: boolean) => void;
      logOpen: boolean;
      setLogOpen: (open: boolean) => void;
    }> = {},
  ) => {
    await act(async () => {
      root.render(
        <MatchModals
          mySeat={0}
          settingsOpen={overrides.settingsOpen ?? false}
          setSettingsOpen={overrides.setSettingsOpen ?? (() => {})}
          logOpen={overrides.logOpen ?? false}
          setLogOpen={overrides.setLogOpen ?? (() => {})}
          referenceOpen={false}
          setReferenceOpen={() => {}}
          scoringOpen={false}
          setScoringOpen={() => {}}
          playersOpen={false}
          setPlayersOpen={() => {}}
          menuOpen={overrides.menuOpen ?? false}
          setMenuOpen={overrides.setMenuOpen ?? (() => {})}
          onLeave={() => {}}
        />,
      );
    });
  };

  const pressKey = async (key: string, repeat = false) => {
    const event = new KeyboardEvent('keydown', {
      key,
      repeat,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(event);
    });
    return event;
  };

  const pressQuestion = (repeat = false) => pressKey('?', repeat);

  const shortcutsOpen = () =>
    host.querySelector('[data-testid="sheet-shortcuts"]')?.getAttribute('data-open') === 'true';

  it('mounts ShortcutsModal last so it opens in front of every other sheet', async () => {
    await renderModals();
    const ids = Array.from(host.querySelectorAll('[data-testid]')).map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(ids).toEqual([
      'sheet-menu',
      'sheet-settings',
      'sheet-log',
      'sheet-reference',
      'sheet-scoring',
      'sheet-players',
      'sheet-shortcuts',
    ]);
  });

  it('toggles ShortcutsModal on ? when idle, ignores repeats, and still closes itself', async () => {
    await renderModals();
    expect(shortcutsOpen()).toBe(false);

    const repeatOpen = await pressQuestion(true);
    expect(repeatOpen.defaultPrevented).toBe(false);
    expect(shortcutsOpen()).toBe(false);

    const openEvent = await pressQuestion(false);
    expect(openEvent.defaultPrevented).toBe(true);
    expect(shortcutsOpen()).toBe(true);

    const repeatClose = await pressQuestion(true);
    expect(repeatClose.defaultPrevented).toBe(false);
    expect(shortcutsOpen()).toBe(true);

    const closeEvent = await pressQuestion(false);
    expect(closeEvent.defaultPrevented).toBe(true);
    expect(shortcutsOpen()).toBe(false);
  });

  it.each([
    ['menuOpen', 'setMenuOpen'],
    ['settingsOpen', 'setSettingsOpen'],
    ['logOpen', 'setLogOpen'],
  ] as const)(
    'opens ShortcutsModal on ? over %s and pops ShortcutsModal first on Escape',
    async (openKey, setterKey) => {
      const setUnderlyingOpen = vi.fn();
      await renderModals({ [openKey]: true, [setterKey]: setUnderlyingOpen });

      const repeatOpen = await pressQuestion(true);
      expect(repeatOpen.defaultPrevented).toBe(false);
      expect(shortcutsOpen()).toBe(false);

      const openEvent = await pressQuestion(false);
      expect(openEvent.defaultPrevented).toBe(true);
      expect(shortcutsOpen()).toBe(true);

      await pressKey('Escape');
      expect(shortcutsOpen()).toBe(false);
      expect(setUnderlyingOpen).not.toHaveBeenCalled();

      await pressKey('Escape');
      expect(setUnderlyingOpen).toHaveBeenCalledTimes(1);
      expect(setUnderlyingOpen).toHaveBeenCalledWith(false);
    },
  );
});
