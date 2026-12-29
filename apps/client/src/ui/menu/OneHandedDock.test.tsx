// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import { OneHandedDock } from './OneHandedDock';
import { ThumbSidePicker } from './ThumbSidePicker';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let host: HTMLDivElement;
let root: DomRoot;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useGame.getState().setSettings({ thumbSide: 'off', locale: 'en' });
  host = document.createElement('div');
  document.body.append(host);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useGame.getState().setSettings({ thumbSide: 'off' });
  vi.unstubAllGlobals();
});

const byTestId = (id: string) => {
  const el = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`no ${id}`);
  return el;
};

/** The picker sits in the page while the mode is off and in the dock while it is on. */
function Home() {
  const side = useGame((s) => s.settings.thumbSide);
  if (side === 'off') return <ThumbSidePicker />;
  return (
    <OneHandedDock
      side={side}
      status={<p data-testid="status" />}
      resume={<button type="button" data-testid="resume" />}
      play={<button type="button" data-testid="play" />}
      online={<button type="button" data-testid="online" />}
      settings={<button type="button" data-testid="settings" />}
    />
  );
}

test('choosing a side saves it and keeps keyboard focus on the choice', async () => {
  await act(async () => root.render(<Home />));
  expect(byTestId('lobby-thumb-off').getAttribute('aria-checked')).toBe('true');

  for (const side of ['left', 'right', 'off'] as const) {
    await act(async () => {
      byTestId(`lobby-thumb-${side}`).focus();
      byTestId(`lobby-thumb-${side}`).click();
    });
    expect(useGame.getState().settings.thumbSide).toBe(side);
    const chosen = byTestId(`lobby-thumb-${side}`);
    expect(chosen.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(chosen);
  }
});

test('the buttons used most are lowest, below any message', async () => {
  useGame.getState().setSettings({ thumbSide: 'right' });
  await act(async () => root.render(<Home />));
  const order = Array.from(byTestId('one-handed-dock').querySelectorAll('[data-testid]'))
    .map((el) => el.getAttribute('data-testid'))
    .filter((id) => !id?.startsWith('lobby-thumb-'));
  expect(order).toEqual(['thumb-side-picker', 'status', 'resume', 'play', 'online', 'settings']);
});

test('Settings is on the chosen side', async () => {
  const direction = () => {
    const row = byTestId('settings').parentElement;
    return row && getComputedStyle(row).flexDirection;
  };
  useGame.getState().setSettings({ thumbSide: 'left' });
  await act(async () => root.render(<Home />));
  expect(direction()).toBe('row-reverse');
  await act(async () => useGame.getState().setSettings({ thumbSide: 'right' }));
  expect(direction()).toBe('row');
});
