import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TouchSwitch, TouchTarget } from './TouchTarget';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));

let root: { render(node: ReactNode): void; unmount(): void };
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => typeof root;
  };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const click = (el: Element | null) => act(async () => (el as HTMLElement).click());

test('a tap beside a small button presses it', async () => {
  const onPress = vi.fn();
  await act(async () =>
    root.render(
      <TouchTarget slop={{ top: 11, bottom: 8 }} accessibilityRole="button" onPress={onPress}>
        <span>x</span>
      </TouchTarget>,
    ),
  );
  const area = host.querySelector('[role="button"] > div') as HTMLElement;
  expect([area.style.top, area.style.bottom]).toEqual(['-11px', '-8px']);
  await click(area);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test.each([true, false])(
  'the entire switch row toggles once with a single focus stop (compact %s)',
  async (compact) => {
    const onChange = vi.fn();
    const render = (disabled: boolean) =>
      act(async () =>
        root.render(
          <TouchSwitch
            testID="sound-row"
            compact={compact}
            accessibilityLabel="Sound"
            value
            disabled={disabled}
            onChange={onChange}
          >
            <span>Sound</span>
            <span>Read tile names</span>
          </TouchSwitch>,
        ),
      );
    await render(false);
    const row = host.querySelector('[data-testid="sound-row"]') as HTMLLabelElement;
    const input = host.querySelector('[role="switch"]');
    expect(row.control).toBe(input);
    expect(host.querySelectorAll('[tabindex="0"], input')).toHaveLength(1);
    await click(row);
    await click(row.children[0] ?? null);
    await click(row.children[1] ?? null);
    await click(input);
    expect(onChange.mock.calls).toEqual([[false], [false], [false], [false]]);
    await render(true);
    await click(row);
    await click(row.children[0] ?? null);
    await click(input);
    expect(onChange).toHaveBeenCalledTimes(4);
  },
);
