import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { onControlKeyDown } from './controlKeys';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

function press(target: Element, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...options });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

const row = document.createElement('div');
const radio = (n: number) => row.querySelectorAll<HTMLElement>('[role="radio"]')[n]!;
beforeEach(() => {
  row.setAttribute('role', 'radiogroup');
  row.innerHTML = `
    <div role="radio" tabindex="0" aria-checked="true"><span>East</span></div>
    <div role="radio" tabindex="-1" aria-disabled="true">South</div>
    <button role="radio" disabled>West</button>
    <div role="radio" tabindex="-1">North</div>`;
  document.body.append(row);
  document.addEventListener('keydown', onControlKeyDown, true);
});

afterEach(() => {
  document.removeEventListener('keydown', onControlKeyDown, true);
  row.remove();
});

it('skips disabled options, wraps and handles events from child labels', () => {
  const select = vi.fn();
  radio(3).onclick = select;
  expect(press(radio(0).querySelector('span')!, 'ArrowDown')).toBe(true);
  expect(document.activeElement).toBe(radio(3));
  expect(select).toHaveBeenCalledOnce();
  expect(press(radio(3), 'ArrowRight')).toBe(true);
  expect(document.activeElement).toBe(radio(0));
  expect(press(radio(0), 'ArrowUp')).toBe(true);
  expect(document.activeElement).toBe(radio(3));
});

it('consumes Home without repeating an active choice and can select an unchecked first option', () => {
  const select = vi.fn();
  radio(0).onclick = select;
  expect(press(radio(0), 'Home')).toBe(true);
  expect(select).not.toHaveBeenCalled();
  radio(0).setAttribute('aria-checked', 'false');
  expect(press(radio(0), 'Home')).toBe(true);
  expect(select).toHaveBeenCalledOnce();
});

it('ignores disabled, repeated, composing and modified activation and leaves inputs alone', () => {
  const click = vi.fn();
  radio(0).onclick = click;
  radio(1).onclick = click;
  press(radio(1), ' ');
  press(radio(0), ' ', { repeat: true });
  expect(press(radio(0), ' ', { isComposing: true })).toBe(false);
  expect(press(radio(0), 'ArrowLeft', { altKey: true })).toBe(false);
  const input = document.createElement('input');
  radio(0).append(input);
  expect(press(input, ' ')).toBe(false);
  expect(press(input, 'End')).toBe(false);
  expect(click).not.toHaveBeenCalled();
  expect(press(radio(0), ' ')).toBe(true);
  expect(click).toHaveBeenCalledOnce();
});
