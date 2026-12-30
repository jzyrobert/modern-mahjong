import { tileFromId } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TileGlyph } from './TileGlyph';
import { TILE_INK } from './tileInk';
import { blank, stubFont } from './tileInkCanvas.testkit';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-svg', () => ({
  default: 'svg',
  Circle: 'circle',
  Ellipse: 'ellipse',
  G: 'g',
  Line: 'line',
  Path: 'path',
  Rect: 'rect',
}));

const FACES = Array.from({ length: 34 }, (_, face) => tileFromId(face * 4));
const MAN_5 = FACES[4]!;

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let host: HTMLDivElement;
let root: DomRoot | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function exported(node: ReactNode): Promise<string> {
  const { renderToString } = (await import('react-dom/server' as string)) as {
    renderToString: (n: ReactNode) => string;
  };
  return renderToString(node);
}

const paths = () => Array.from(host.querySelectorAll('path'), (p) => p.getAttribute('d'));

it('the exported page is drawn with the font', async () => {
  host.innerHTML = await exported(<TileGlyph t={MAN_5} width={36} />);
  expect(host.textContent).toBe('五萬');
  expect(paths()).toEqual([]);
});

it('a browser without the characters redraws the exported page in our strokes', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const looks = stubFont(() => blank);
  const node = <TileGlyph t={MAN_5} width={72} />;
  host.innerHTML = await exported(node);
  const { hydrateRoot } = (await import('react-dom/client' as string)) as {
    hydrateRoot: (el: Element, n: ReactNode) => DomRoot;
  };
  await act(async () => {
    root = hydrateRoot(host, node);
  });
  expect(errors).not.toHaveBeenCalled();
  expect(host.textContent).toBe('');
  const drawn = Array.from(host.querySelectorAll('path'));
  expect(drawn.map((p) => p.getAttribute('d'))).toEqual([TILE_INK.五!.d, TILE_INK.萬!.d]);
  expect(drawn.map((p) => p.getAttribute('stroke'))).toEqual(['#2a2418', '#b03220']);
  expect(drawn.map((p) => p.closest('svg')!.getAttribute('width'))).toEqual(['36', '24']);

  // Every other face too: none is left blank, and none looks like another.
  await act(async () => {
    root?.render(
      FACES.map((t, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the faces never move
        <div key={i} data-face="">
          <TileGlyph t={t} width={36} />
        </div>
      )),
    );
  });
  expect(host.textContent).toBe('');
  const faces = Array.from(host.querySelectorAll('[data-face]'));
  expect(faces.every((f) => f.querySelector('path, circle, rect'))).toBe(true);
  expect(new Set(faces.map((f) => f.innerHTML)).size).toBe(34);
  expect(looks).toHaveBeenCalledTimes(1);
});
