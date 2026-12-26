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
  return ({ open, onClose }: { open: boolean; onClose: () => void }) => {
    if (trackLayer) useDismissLayer(open, onClose);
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
    overrides: Partial<{ settingsOpen: boolean; logOpen: boolean }> = {},
  ) => {
    await act(async () => {
      root.render(
        <MatchModals
          mySeat={0}
          settingsOpen={overrides.settingsOpen ?? false}
          setSettingsOpen={() => {}}
          logOpen={overrides.logOpen ?? false}
          setLogOpen={() => {}}
          referenceOpen={false}
          setReferenceOpen={() => {}}
          scoringOpen={false}
          setScoringOpen={() => {}}
          playersOpen={false}
          setPlayersOpen={() => {}}
          menuOpen={false}
          setMenuOpen={() => {}}
          onLeave={() => {}}
        />,
      );
    });
  };

  const pressQuestion = async (repeat = false) => {
    const event = new KeyboardEvent('keydown', {
      key: '?',
      repeat,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(event);
    });
    return event;
  };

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

  it('ignores ? while another dialog is open', async () => {
    await renderModals({ logOpen: true });
    const event = await pressQuestion(false);
    expect(event.defaultPrevented).toBe(false);
    expect(shortcutsOpen()).toBe(false);
  });
});
