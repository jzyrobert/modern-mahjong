import { DEFAULT_RULES, type RuleConfig } from '@mahjong/game-logic';
import { type Action, rulePatchSchema } from '@mahjong/protocol';
import { act, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import { RulePanel } from './RulePanel';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Pressable: ({
    children,
    onPress,
    disabled,
    testID,
    tabIndex,
    accessibilityRole,
    accessibilityLabel,
    'aria-checked': ariaChecked,
    'aria-expanded': ariaExpanded,
  }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
    disabled?: boolean;
    testID?: string;
    tabIndex?: number;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    'aria-checked'?: boolean;
    'aria-expanded'?: boolean;
  }) => (
    <button
      type="button"
      disabled={disabled}
      data-testid={testID}
      tabIndex={tabIndex}
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-checked={ariaChecked}
      aria-expanded={ariaExpanded}
      onClick={onPress}
    >
      {typeof children === 'function' ? children({ pressed: false }) : children}
    </button>
  ),
  Switch: ({
    value,
    disabled,
    onValueChange,
    accessibilityLabel,
  }: {
    value?: boolean;
    disabled?: boolean;
    onValueChange?: (v: boolean) => void;
    accessibilityLabel?: string;
  }) => (
    <input
      type="checkbox"
      role="switch"
      aria-label={accessibilityLabel}
      aria-checked={Boolean(value)}
      checked={Boolean(value)}
      disabled={disabled}
      onChange={(e) => onValueChange?.(e.target.checked)}
    />
  ),
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: ({
    value,
    onChangeText,
    onBlur,
    editable,
    accessibilityLabel,
    testID,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    onBlur?: () => void;
    editable?: boolean;
    accessibilityLabel?: string;
    testID?: string;
  }) => (
    <input
      type="text"
      value={value ?? ''}
      disabled={editable === false}
      aria-label={accessibilityLabel}
      data-testid={testID}
      onChange={(e) => onChangeText?.(e.target.value)}
      onBlur={onBlur}
    />
  ),
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

function setInputValueAndBlur(input: HTMLInputElement, value: string): void {
  input.focus();
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  valueSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.blur();
}

describe('RulePanel', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useGame.getState().setSettings({ lobbyRulePrefs: { faanMin: 0, turnTimeoutMs: 20_000 } });
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().setSettings({ lobbyRulePrefs: { faanMin: 0, turnTimeoutMs: 20_000 } });
    vi.unstubAllGlobals();
  });

  it('keeps custom presets reachable for hosts and skips every guest rule', async () => {
    const rules = { ...DEFAULT_RULES, faanMin: 1 as const };
    await act(async () => root.render(<RulePanel rules={rules} isHost onAction={vi.fn()} />));
    const presets = () =>
      Array.from(host.querySelectorAll<HTMLElement>('[data-testid^="rule-preset-"]'));
    expect(presets().length).toBeGreaterThan(1);
    expect(presets().every((option) => option.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(presets().filter((option) => option.tabIndex === 0)).toEqual([presets()[0]]);
    await act(async () =>
      root.render(<RulePanel rules={rules} isHost={false} onAction={vi.fn()} />),
    );
    expect(host.querySelectorAll('[role="radio"][tabindex="0"]')).toHaveLength(0);
    expect(presets().every((option) => option.tabIndex === -1)).toBe(true);
  });

  it.each([
    ['10.1234', 10_123],
    ['19.99', 19_990],
    ['12.6', 12_600],
    ['10,5', 10_500],
    ['1', 5_000],
    ['999', 120_000],
    ['abc', 5_000],
  ])(
    'rounds %s seconds to integer %d ms matching rulePatchSchema and lobbyRulePrefs',
    async (raw, expectedMs) => {
      const onAction = vi.fn<(a: Action) => void>();
      await act(async () => {
        root.render(
          <RulePanel
            rules={{ ...DEFAULT_RULES, turnTimeoutMs: 20_000 }}
            isHost
            onAction={onAction}
          />,
        );
      });

      const input = host.querySelector('[data-testid="turn-timeout-seconds"]') as HTMLInputElement;
      expect(input).not.toBeNull();

      await act(async () => {
        setInputValueAndBlur(input, raw);
      });

      expect(onAction).toHaveBeenCalledTimes(1);
      const emitted = onAction.mock.calls[0]?.[0];
      expect(emitted).toEqual({ t: 'setRules', rules: { turnTimeoutMs: expectedMs } });
      if (emitted?.t === 'setRules') {
        expect(Number.isInteger(emitted.rules.turnTimeoutMs)).toBe(true);
        expect(rulePatchSchema.safeParse(emitted.rules).success).toBe(true);
      }
      expect(useGame.getState().settings.lobbyRulePrefs.turnTimeoutMs).toBe(expectedMs);
      expect(Number.isInteger(useGame.getState().settings.lobbyRulePrefs.turnTimeoutMs)).toBe(true);
    },
  );

  it('does not emit when rounded ms equals the current turnTimeoutMs', async () => {
    const onAction = vi.fn<(a: Action) => void>();
    await act(async () => {
      root.render(
        <RulePanel
          rules={{ ...DEFAULT_RULES, turnTimeoutMs: 10_123 }}
          isHost
          onAction={onAction}
        />,
      );
    });

    const input = host.querySelector('[data-testid="turn-timeout-seconds"]') as HTMLInputElement;
    await act(async () => {
      setInputValueAndBlur(input, '10.1234');
    });

    expect(onAction).not.toHaveBeenCalled();
    expect(input.value).toBe('10.123');
  });

  it('keeps fractional seconds when a committed timer remounts the field', async () => {
    const onAction = vi.fn<(a: Action) => void>();
    // Feeds each edit back as the new rules, the way the live table does.
    function Table() {
      const [rules, setRules] = useState<RuleConfig>({ ...DEFAULT_RULES, turnTimeoutMs: 20_000 });
      return (
        <RulePanel
          rules={rules}
          isHost
          onAction={(action) => {
            onAction(action);
            if (action.t === 'setRules') {
              setRules((live) => ({ ...live, ...action.rules }) as RuleConfig);
            }
          }}
        />
      );
    }
    const field = () =>
      host.querySelector('[data-testid="turn-timeout-seconds"]') as HTMLInputElement;

    await act(async () => root.render(<Table />));
    const before = field();
    await act(async () => setInputValueAndBlur(before, '10.1234'));

    expect(field()).not.toBe(before);
    expect(field().value).toBe('10.123');
    expect(onAction).toHaveBeenCalledTimes(1);

    // Leaving the field again must not move the saved time.
    await act(async () => {
      field().focus();
      field().blur();
    });
    expect(field().value).toBe('10.123');
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(useGame.getState().settings.lobbyRulePrefs.turnTimeoutMs).toBe(10_123);

    // A collapsed panel starts on its one-line summary.
    const saved = { ...DEFAULT_RULES, turnTimeoutMs: 10_123 };
    await act(async () =>
      root.render(<RulePanel key="summary" rules={saved} isHost collapsible onAction={onAction} />),
    );
    expect(host.textContent).toContain('10.123 s turns');
  });
});
