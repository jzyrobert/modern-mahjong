import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { enterDialog } from './modalFocus';
import { isDialogOpen, useDismissLayer } from './useDismissLayer';

const native = vi.hoisted(() => ({
  Platform: { OS: 'web' },
  BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));
vi.mock('react-native', () => native);

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
const closed: string[] = [];

/** A dialog that leaves the tree when asked to close, like the real ones. */
function Dialog({ name }: { name: string }) {
  useDismissLayer(true, () => {
    closed.push(name);
    render(names.filter((n) => n !== name));
  });
  return null;
}

let names: string[] = [];
function render(next: string[]): void {
  names = next;
  root.render(names.map((name) => createElement(Dialog, { key: name, name })));
}

/** One physical key press: both halves reach the page. */
async function pressEscape(init: KeyboardEventInit = {}, target = document.body): Promise<void> {
  await act(async () => {
    for (const type of ['keydown', 'keyup']) {
      target.dispatchEvent(
        new KeyboardEvent(type, { key: 'Escape', bubbles: true, cancelable: true, ...init }),
      );
    }
  });
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  native.Platform.OS = 'web';
  closed.length = 0;
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  root = createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test('table shortcuts wait for the closing scrim but Escape only dismisses once', async () => {
  const portal = document.createElement('div');
  portal.setAttribute('aria-modal', 'true');
  document.body.append(portal);
  const leave = enterDialog(portal);
  try {
    await act(async () => render(['sheet']));
    await pressEscape();
    expect(closed).toEqual(['sheet']);
    await pressEscape();
    expect(closed).toEqual(['sheet']);
    expect(isDialogOpen()).toBe(true);
  } finally {
    portal.remove();
    leave();
  }
  expect(isDialogOpen()).toBe(false);
});

test('each Escape press closes only the dialog in front', async () => {
  await act(async () => render(['sheet']));
  await act(async () => render(['sheet', 'detail']));

  await pressEscape();
  expect(closed).toEqual(['detail']);

  await pressEscape();
  expect(closed).toEqual(['detail', 'sheet']);

  await pressEscape();
  expect(closed).toEqual(['detail', 'sheet']);
});

test('a dialog that re-renders with a new close handler keeps its place', async () => {
  await act(async () => render(['sheet']));
  await act(async () => render(['sheet', 'detail']));
  // The parent of `sheet` renders again while `detail` is in front.
  await act(async () => render([...names]));

  await pressEscape();
  expect(closed).toEqual(['detail']);
});

test('holding Escape down closes one dialog', async () => {
  await act(async () => render(['sheet']));
  await act(async () => render(['sheet', 'detail']));

  await pressEscape();
  await pressEscape({ repeat: true });
  expect(closed).toEqual(['detail']);
});

test('Escape closes the dialog from a text field that keeps its key events to itself', async () => {
  const field = document.body.appendChild(document.createElement('input'));
  field.addEventListener('keydown', (e) => e.stopPropagation());
  await act(async () => render(['search']));

  await pressEscape({ isComposing: true }, field);
  expect(closed).toEqual([]);

  await pressEscape({}, field);
  expect(closed).toEqual(['search']);
  field.remove();
});

test('Android hardware back closes the dialog', async () => {
  native.Platform.OS = 'android';
  await act(async () => render(['sheet']));

  const [event, onBack] = native.BackHandler.addEventListener.mock.calls.at(-1) as unknown as [
    string,
    () => boolean,
  ];
  expect(event).toBe('hardwareBackPress');
  await act(async () => {
    expect(onBack()).toBe(true);
  });
  expect(closed).toEqual(['sheet']);
});
