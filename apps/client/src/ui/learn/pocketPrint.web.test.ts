import { type ReactNode, act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePocketPrintStyles } from './pocketPrint.web';

const STYLE_ID = 'mahjong-pocket-card-print-styles';

function PocketCardProbe() {
  usePocketPrintStyles();
  return createElement('div', { 'data-testid': 'pocket-card' });
}

let hostA: HTMLElement;
let hostB: HTMLElement;
let rootA: { render(children: ReactNode): void; unmount(): void };
let rootB: { render(children: ReactNode): void; unmount(): void };

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => typeof rootA;
  };
  hostA = document.createElement('div');
  hostB = document.createElement('div');
  document.body.append(hostA, hostB);
  rootA = createRoot(hostA);
  rootB = createRoot(hostB);
});

afterEach(async () => {
  await act(async () => {
    rootA.unmount();
    rootB.unmount();
  });
  hostA.remove();
  hostB.remove();
  document.getElementById(STYLE_ID)?.remove();
  vi.unstubAllGlobals();
});

describe('usePocketPrintStyles', () => {
  it('injects the pocket print style tag on mount and removes it on unmount', async () => {
    expect(document.getElementById(STYLE_ID)).toBeNull();

    await act(async () => {
      rootA.render(createElement(PocketCardProbe));
    });
    expect(document.getElementById(STYLE_ID)).not.toBeNull();
    expect(document.head.querySelectorAll(`#${STYLE_ID}`)).toHaveLength(1);

    await act(async () => {
      rootA.unmount();
    });
    expect(document.getElementById(STYLE_ID)).toBeNull();
  });

  it('uses a mount refcount so unmounting one instance preserves styles until the last unmounts', async () => {
    await act(async () => {
      rootA.render(createElement(PocketCardProbe));
      rootB.render(createElement(PocketCardProbe));
    });
    expect(document.head.querySelectorAll(`#${STYLE_ID}`)).toHaveLength(1);

    await act(async () => {
      rootA.unmount();
    });
    expect(document.getElementById(STYLE_ID)).not.toBeNull();

    await act(async () => {
      rootB.unmount();
    });
    expect(document.getElementById(STYLE_ID)).toBeNull();

    // Mounting again after full unmount cleanly re-injects and cleans up.
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => typeof rootA;
    };
    rootA = createRoot(hostA);
    await act(async () => {
      rootA.render(createElement(PocketCardProbe));
    });
    expect(document.getElementById(STYLE_ID)).not.toBeNull();
  });
});
