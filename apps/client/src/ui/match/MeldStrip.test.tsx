import type { Meld, Tile } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale, Terminology } from '../../i18n';
import { useGame } from '../../state/game';
import { MeldStrip } from './MeldStrip';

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

const suit = (rank: 1 | 2 | 3 | 4 | 5, copy = 0): Tile => ({
  kind: 'suit',
  suit: 'man',
  rank,
  copy: copy as 0 | 1 | 2 | 3,
});

const ALL_MELDS: Meld[] = [
  { kind: 'chi', tiles: [suit(1), suit(2), suit(3)] },
  { kind: 'peng', tiles: [0, 1, 2].map((c) => suit(4, c)) },
  { kind: 'gang-exposed', tiles: [0, 1, 2, 3].map((c) => suit(5, c)) },
  { kind: 'gang-concealed', tiles: [0, 1, 2, 3].map((c) => suit(2, c)) },
  { kind: 'gang-promoted', tiles: [0, 1, 2, 3].map((c) => suit(3, c)) },
];

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('MeldStrip localized meld labels', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useGame.getState().reset();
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
    vi.unstubAllGlobals();
  });

  const renderMelds = async (
    locale: Locale,
    terminology: Terminology,
    opts: { melds?: readonly Meld[]; showKindLabel?: boolean } = {},
  ) => {
    useGame.getState().setSettings({ locale, terminology });
    await act(async () => {
      root.render(
        <MeldStrip melds={opts.melds ?? ALL_MELDS} showKindLabel={opts.showKindLabel ?? true} />,
      );
    });
  };

  it.each([
    ['en', 'mandarin', ['CHI', 'PENG', 'EXPOSED GANG', 'CONCEALED GANG', 'PROMOTED GANG']],
    ['en', 'cantonese', ['SHEUNG', 'PUNG', 'EXPOSED KONG', 'CONCEALED KONG', 'PROMOTED KONG']],
    ['zh-HK', 'mandarin', ['吃', '碰', '明槓', '暗槓', '加槓']],
    ['zh-HK', 'cantonese', ['上', '碰', '明槓', '暗槓', '加槓']],
    ['zh-Hans', 'mandarin', ['吃', '碰', '明杠', '暗杠', '加杠']],
    ['zh-Hans', 'cantonese', ['上', '碰', '明杠', '暗杠', '加杠']],
  ] as const)(
    'renders localized labels without raw enum text for %s / %s',
    async (locale, terminology, expected) => {
      await renderMelds(locale, terminology);
      const text = host.textContent ?? '';
      expect(text).not.toMatch(/GANG-(EXPOSED|CONCEALED|PROMOTED)/);
      for (const label of expected) {
        expect(text).toContain(label);
      }
    },
  );

  it.each([
    ['en', 'mandarin', 'CONCEALED GANG'],
    ['en', 'cantonese', 'CONCEALED KONG'],
    ['zh-HK', 'cantonese', '暗槓'],
    ['zh-Hans', 'mandarin', '暗杠'],
  ] as const)(
    'uses the localized label for hidden concealed-gang accessibilityLabel in %s / %s',
    async (locale, terminology, expected) => {
      await renderMelds(locale, terminology, {
        melds: [{ kind: 'gang-concealed', tiles: [0, 1, 2, 3].map((c) => suit(2, c)) }],
        showKindLabel: false,
      });
      const el = host.querySelector('[aria-label]');
      expect(el?.getAttribute('aria-label')).toBe(expected);
    },
  );

  it('renders nothing when melds is empty', async () => {
    await renderMelds('en', 'mandarin', { melds: [] });
    expect(host.innerHTML).toBe('');
  });
});
