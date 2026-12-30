import { act, type ReactNode, type Ref, useImperativeHandle } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FlipBagProvider, FlipView } from './FlipBag';

const h = vi.hoisted(() => ({
  reduced: false,
  rect: [0, 0, 0, 0],
  layout: () => {},
  /** Where each animation starts from, x then y. */
  moves: [] as number[],
}));

vi.mock('../state/game', () => ({ useGame: () => false }));
vi.mock('./tutorial/useReducedMotion', () => ({ useReducedMotion: () => h.reduced }));
vi.mock('react-native', () => {
  class Value {
    from = 0;
    setValue(v: number) {
      this.from = v;
    }
    stopAnimation() {}
  }
  const View = ({
    ref,
    onLayout,
    children,
  }: {
    ref: Ref<object>;
    onLayout: () => void;
    children?: ReactNode;
  }) => {
    h.layout = onLayout;
    useImperativeHandle(ref, () => ({
      measureInWindow: (cb: (...r: number[]) => void) => cb(...h.rect),
    }));
    return <div>{children}</div>;
  };
  return {
    Easing: { out: () => 0, cubic: 0 },
    Animated: {
      View,
      Value,
      timing: (v: Value) => ({ start: () => h.moves.push(v.from) }),
      parallel: (all: { start: () => void }[]) => ({
        start: () => {
          for (const a of all) a.start();
        },
      }),
    },
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}
let root: DomRoot;

const layoutAt = (...rect: number[]) => {
  h.rect = rect;
  h.layout();
};

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  h.reduced = false;
  h.moves = [];
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  root = createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () =>
    root.render(
      <FlipBagProvider>
        <FlipView flipId="tile-1">tile</FlipView>
      </FlipBagProvider>,
    ),
  );
}

test('a tile stays put when its screen is covered and shown again, and still slides on a move', async () => {
  await mount();
  layoutAt(300, 500, 40, 56);
  layoutAt(0, 0, 0, 0);
  layoutAt(300, 500, 40, 56);
  expect(h.moves).toEqual([]);
  layoutAt(340, 490, 40, 56);
  expect(h.moves).toEqual([-40, 10]);
});

test('a tile that moved without a layout event does not slide when its screen comes back', async () => {
  await mount();
  layoutAt(36, 507, 38, 53);
  // The winning tile joins the hand and pushes this one along. Its size stays the
  // same, so the web reports nothing until the screen is covered and shown again.
  layoutAt(0, 0, 0, 0);
  layoutAt(0, 0, 0, 0);
  layoutAt(15, 507, 38, 53);
  expect(h.moves).toEqual([]);
  // The next move starts from the place it came back to.
  layoutAt(57, 507, 38, 53);
  expect(h.moves).toEqual([-42, 0]);
});

test('reduced motion never slides a tile', async () => {
  h.reduced = true;
  await mount();
  layoutAt(300, 500, 40, 56);
  layoutAt(340, 490, 40, 56);
  expect(h.moves).toEqual([]);
});
