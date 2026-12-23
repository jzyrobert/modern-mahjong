import { describe, expect, it, vi } from 'vitest';
import { type FocusableElementLike, restoreFocusIfConnected } from './modalFocus';

describe('modalFocus', () => {
  it('restores focus to a connected element with preventScroll', () => {
    const focus = vi.fn();
    const el: FocusableElementLike = { isConnected: true, focus };
    expect(restoreFocusIfConnected(el)).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('skips disconnected or null elements and swallows focus errors', () => {
    const disconnectedFocus = vi.fn();
    expect(restoreFocusIfConnected({ isConnected: false, focus: disconnectedFocus })).toBe(false);
    expect(disconnectedFocus).not.toHaveBeenCalled();

    expect(restoreFocusIfConnected(null)).toBe(false);

    const throwing: FocusableElementLike = {
      isConnected: true,
      focus: () => {
        throw new Error('blocked');
      },
    };
    expect(restoreFocusIfConnected(throwing)).toBe(false);
  });
});
