import type { ClaimTerms, Locale } from '../../i18n';

export type ShortcutAction = 'toggle-shortcuts' | 'toggle-hint';

export interface ShortcutKeyEventLike {
  key: string;
  ctrlKey?: boolean | undefined;
  metaKey?: boolean | undefined;
  altKey?: boolean | undefined;
  target?: unknown;
}

interface EditableTargetLike {
  tagName?: unknown;
  isContentEditable?: unknown;
  getAttribute?: ((name: string) => string | null) | undefined;
}

/**
 * True when a DOM keyboard event originated inside an editable input,
 * textarea, select, or contentEditable element so global hotkeys never
 * hijack typing in chat, display name, or room-code fields.
 */
export function isEditableEventTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as EditableTargetLike;
  if (el.isContentEditable === true) return true;
  if (typeof el.tagName === 'string') {
    const tag = el.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  }
  if (typeof el.getAttribute === 'function') {
    const role = el.getAttribute('role');
    if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;
  }
  return false;
}

/**
 * Resolve a safe global web hotkey into a match shortcut action, returning
 * `null` when modifier keys are held or an editable element is focused.
 */
export function matchShortcutAction(e: ShortcutKeyEventLike): ShortcutAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (isEditableEventTarget(e.target)) return null;
  if (e.key === '?') return 'toggle-shortcuts';
  if (e.key === 'h' || e.key === 'H') return 'toggle-hint';
  return null;
}

export type ClaimCall = keyof ClaimTerms;

/** The key for each answer to a discard. */
export const CLAIM_KEYS: Record<ClaimCall, string> = {
  peng: 'P',
  chi: 'C',
  gang: 'G',
  hu: 'W',
  pass: 'X',
};

/** The answer to a discard that a key press stands for, or `null`. */
export function claimForKey(e: ShortcutKeyEventLike): ClaimCall | null {
  if (e.ctrlKey || e.metaKey || e.altKey || isEditableEventTarget(e.target)) return null;
  const key = e.key.toUpperCase();
  return (Object.keys(CLAIM_KEYS) as ClaimCall[]).find((call) => CLAIM_KEYS[call] === key) ?? null;
}

export interface ShortcutEntry {
  keys: string;
  description: string;
}

export const MATCH_SHORTCUTS: readonly ShortcutEntry[] = [
  { keys: '?', description: 'Open or close keyboard shortcuts' },
  { keys: 'H', description: 'Toggle solo practice coaching hint (when enabled)' },
  { keys: 'Esc', description: 'Close active sheet, menu, or modal' },
];

export const REPLAY_SHORTCUTS: readonly ShortcutEntry[] = [
  { keys: 'Space', description: 'Play / pause replay' },
  { keys: '← / →', description: 'Step backward / forward one frame' },
  { keys: '[ / ]', description: 'Jump to previous / next hand bookmark' },
  { keys: ', / .', description: 'Jump to previous / next mistake' },
];

const LOCALIZED_SHORTCUTS: Record<
  Locale,
  { match: readonly ShortcutEntry[]; replay: readonly ShortcutEntry[] }
> = {
  en: {
    match: MATCH_SHORTCUTS,
    replay: REPLAY_SHORTCUTS,
  },
  'zh-HK': {
    match: [
      { keys: '?', description: '開啟或關閉鍵盤快捷鍵說明' },
      { keys: 'H', description: '切換單人練習教練提示（啟用時）' },
      { keys: 'Esc', description: '關閉目前彈窗、選單或面板' },
    ],
    replay: [
      { keys: 'Space', description: '播放 / 暫停回放' },
      { keys: '← / →', description: '後退 / 前進一步' },
      { keys: '[ / ]', description: '跳至上一局 / 下一局書籤' },
      { keys: ', / .', description: '跳至上一個 / 下一個失誤' },
    ],
  },
  'zh-Hans': {
    match: [
      { keys: '?', description: '打开或关闭键盘快捷键说明' },
      { keys: 'H', description: '切换单人练习教练提示（启用时）' },
      { keys: 'Esc', description: '关闭当前弹窗、菜单或面板' },
    ],
    replay: [
      { keys: 'Space', description: '播放 / 暂停回放' },
      { keys: '← / →', description: '后退 / 前进一步' },
      { keys: '[ / ]', description: '跳至上一局 / 下一局书签' },
      { keys: ', / .', description: '跳至上一个 / 下一个失误' },
    ],
  },
};

export function localizedShortcuts(locale: Locale): {
  match: readonly ShortcutEntry[];
  replay: readonly ShortcutEntry[];
} {
  return LOCALIZED_SHORTCUTS[locale] ?? LOCALIZED_SHORTCUTS.en;
}
