import { describe, expect, it } from 'vitest';
import {
  MATCH_SHORTCUTS,
  REPLAY_SHORTCUTS,
  claimForKey,
  isEditableEventTarget,
  localizedShortcuts,
  matchShortcutAction,
} from './keyboardShortcuts';

describe('keyboardShortcuts', () => {
  it('detects editable form inputs and contentEditable targets', () => {
    expect(isEditableEventTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'textarea' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(
      isEditableEventTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'role' ? 'textbox' : null),
      }),
    ).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV' })).toBe(false);
    expect(isEditableEventTarget(null)).toBe(false);
  });

  it('resolves ? and H hotkeys while ignoring modifiers and editable targets', () => {
    expect(matchShortcutAction({ key: '?' })).toBe('toggle-shortcuts');
    expect(matchShortcutAction({ key: 'h' })).toBe('toggle-hint');
    expect(matchShortcutAction({ key: 'H' })).toBe('toggle-hint');

    expect(matchShortcutAction({ key: '?', ctrlKey: true })).toBeNull();
    expect(matchShortcutAction({ key: 'h', metaKey: true })).toBeNull();
    expect(matchShortcutAction({ key: '?', target: { tagName: 'INPUT' } })).toBeNull();
    expect(
      matchShortcutAction({ key: 'h', target: { tagName: 'DIV', isContentEditable: true } }),
    ).toBeNull();
    expect(matchShortcutAction({ key: 'a' })).toBeNull();
  });

  it('resolves claim keys in either case, but not with a modifier or while typing', () => {
    expect(claimForKey({ key: 'p' })).toBe('peng');
    expect(claimForKey({ key: 'X' })).toBe('pass');
    expect(claimForKey({ key: 'x', ctrlKey: true })).toBeNull();
    expect(claimForKey({ key: 'x', target: { tagName: 'INPUT' } })).toBeNull();
    expect(claimForKey({ key: 'a' })).toBeNull();
  });

  it('exposes non-empty match and replay shortcut reference tables across all locales', () => {
    expect(MATCH_SHORTCUTS.length).toBeGreaterThanOrEqual(3);
    expect(REPLAY_SHORTCUTS.length).toBeGreaterThanOrEqual(3);
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const loc = localizedShortcuts(locale);
      expect(loc.match).toHaveLength(MATCH_SHORTCUTS.length);
      expect(loc.replay).toHaveLength(REPLAY_SHORTCUTS.length);
      for (const e of [...loc.match, ...loc.replay]) {
        expect(e.keys.trim().length).toBeGreaterThan(0);
        expect(e.description.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
