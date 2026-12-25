import { type ReactNode, act } from 'react';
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
        x
      </TouchTarget>,
    ),
  );
  const area = host.querySelector('[role="button"] > div') as HTMLElement;
  expect([area.style.top, area.style.bottom]).toEqual(['-11px', '-8px']);
  await click(area);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('a switch turns once, whether it or the space beside it is tapped', async () => {
  const onChange = vi.fn();
  const render = (disabled: boolean) =>
    act(async () =>
      root.render(
        <TouchSwitch accessibilityLabel="Sound" value disabled={disabled} onChange={onChange} />,
      ),
    );
  await render(false);
  const beside = host.querySelector('[aria-hidden="true"]');
  await click(beside);
  expect(onChange.mock.calls).toEqual([[false]]);
  await click(host.querySelector('[role="switch"]'));
  expect(onChange.mock.calls).toEqual([[false], [false]]);
  expect(host.querySelectorAll('[tabindex="0"], input')).toHaveLength(1);
  await render(true);
  await click(beside);
  expect(onChange).toHaveBeenCalledTimes(2);
});
