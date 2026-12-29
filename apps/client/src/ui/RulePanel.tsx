import {
  FAAN_OPTIONS,
  FAAN_UNCAPPED,
  faanCapOf,
  type MatchLength,
  type PayoutMode,
} from '@mahjong/game-logic';
import type { Action, RuleConfig } from '@mahjong/protocol';
import { useState } from 'react';
import { Pressable, Text, TextInput, View, type ViewStyle } from 'react-native';
import { useI18n } from '../i18n';
import { useGame } from '../state/game';
import {
  matchingPresetId,
  presetLabel,
  presetRulePatch,
  RULE_PRESETS,
  type RulePresetId,
} from './match/rulePresets';
import { GLASS_SHEET, glassSwitchProps } from './match/sheetTheme';
import { MENU } from './menu/palette';
import { TouchSwitch, TouchTarget } from './TouchTarget';

interface RulePanelProps {
  rules: RuleConfig;
  isHost: boolean;
  onAction: (a: Action) => void;
  /** Start collapsed to a one-line summary with a disclosure (keeps the
   *  between-hand result card and short phone lobbies compact). */
  collapsible?: boolean;
  /** Omit outer card box so it sits inside a shared glass panel. */
  flat?: boolean;
  /** Tighten vertical row gap and tuck advanced options behind a toggle. */
  compact?: boolean;
  /** Hide disabled timeout input when unlimited. */
  hideDisabledTimeout?: boolean;
}

function ruleChipStyle(
  active: boolean,
  pressed: boolean,
  disabled: boolean,
  paddingHorizontal = 10,
): ViewStyle {
  return {
    borderWidth: 1,
    borderColor: GLASS_SHEET.goldBorder,
    backgroundColor: active
      ? MENU.gold
      : pressed && !disabled
        ? MENU.goldTint
        : GLASS_SHEET.surface,
    borderRadius: 8,
    paddingHorizontal,
    paddingVertical: 6,
    opacity: disabled ? 0.6 : 1,
  };
}

const TURN_TIMER_OFF = 0;
const TURN_TIMER_DEFAULT_MS = 20_000;

const MATCH_LENGTHS: readonly MatchLength[] = ['endless', 'east', 'full'];
const PAYOUT_MODES: readonly PayoutMode[] = ['linear', 'hk-exponential'];
const FAAN_CAPS: readonly number[] = [FAAN_UNCAPPED, 8, 10, 13];

/**
 * Match-rules editor.
 * Faan-min becomes a row of selectable chips and turn-timer surfaces
 * as a switch + seconds input. Seven-pairs and thirteen-orphans no
 * longer have their own toggles — both shapes are always legal — and
 * the auto-sort behaviour setting is gone too (initial sort is always
 * `'suit'`; the SortPicker overrides immediately if the user wants
 * something else).
 *
 * Every host-side edit also writes faanMin + turnTimeoutMs into
 * `settings.lobbyRulePrefs` via `setSettings`, so the user's chosen
 * values stick across matches — the lobby's `useEffect` re-applies
 * them via `setRules` on the next match's first paint.
 */
export function RulePanel({
  rules,
  isHost,
  onAction,
  collapsible = false,
  flat = false,
  compact = false,
  hideDisabledTimeout = false,
}: RulePanelProps) {
  const { t, m } = useI18n();
  const [open, setOpen] = useState(!collapsible);
  // In compact 3D phone-landscape/sideScene layouts, keep advanced scoring &
  // match-length options tucked behind a lightweight disclosure so the panel
  // height stays identical unless expanded.
  const [advancedOpen, setAdvancedOpen] = useState(!compact);
  // In the 3D glass lobby (`flat`), keep the 4 preset chips tucked behind a
  // zero-extra-height toggle on the Rules header row so the 412×915 portrait
  // panel never overflows its vertical budget at rest.
  const [presetsOpen, setPresetsOpen] = useState(!flat && !compact);
  const setSettings = useGame((s) => s.setSettings);
  const set = (patch: Partial<RuleConfig>) => {
    onAction({ t: 'setRules', rules: patch });
    // Mirror the persisted lobby prefs whenever the host edits a
    // field the prefs care about. Anything else (claim windows,
    // allow* flags) is per-match and doesn't need to stick.
    //
    // Read live `lobbyRulePrefs` here rather than from a render-time
    // closure: two same-frame edits (e.g. faanMin chip + turn-timer
    // toggle clicked in quick succession) would otherwise each merge
    // their patch onto the same stale snapshot and the second write
    // would clobber the first. `useGame.getState()` returns the most
    // recent store value synchronously, so the second `set` sees the
    // first's persisted result and composes correctly.
    const prefsPatch: Partial<{ faanMin: RuleConfig['faanMin']; turnTimeoutMs: number }> = {};
    if (patch.faanMin !== undefined) prefsPatch.faanMin = patch.faanMin;
    if (patch.turnTimeoutMs !== undefined) prefsPatch.turnTimeoutMs = patch.turnTimeoutMs;
    if (Object.keys(prefsPatch).length > 0) {
      const liveLobbyPrefs = useGame.getState().settings.lobbyRulePrefs;
      setSettings({ lobbyRulePrefs: { ...liveLobbyPrefs, ...prefsPatch } });
    }
  };
  const disabled = !isHost;
  const turnTimerOff = rules.turnTimeoutMs === TURN_TIMER_OFF;
  const activeLength: MatchLength = rules.matchLength ?? 'endless';
  const activePayout: PayoutMode = rules.payoutMode ?? 'linear';
  const faanCap = faanCapOf(rules);
  const activeExtendedYaku = rules.extendedYaku === true;
  const activePreset = matchingPresetId(rules);
  const presetOptions: ReadonlyArray<{ value: RulePresetId; label: string }> = RULE_PRESETS.map(
    (p) => ({ value: p.id, label: presetLabel(p.id, t) }),
  );

  const extraParts: string[] = [];
  if (activeLength !== 'endless') {
    extraParts.push(m.matchLengths[activeLength]);
  }
  if (activePayout === 'hk-exponential') extraParts.push(m.payoutModes[activePayout]);
  if (faanCap !== null) extraParts.push(m.cap(faanCap).toLowerCase());
  if (activeExtendedYaku) extraParts.push(m.extendedYaku);
  const summary = [
    m.rulesSummary(rules.faanMin, turnTimerOff ? null : rules.turnTimeoutMs / 1000),
    ...extraParts,
  ].join(' · ');
  const heading = (
    <Text
      style={{
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 2,
        textTransform: 'uppercase',
        color: GLASS_SHEET.text2,
      }}
    >
      {m.rules}
    </Text>
  );

  return (
    <View
      style={{
        backgroundColor: flat ? 'transparent' : GLASS_SHEET.surface,
        borderColor: flat ? 'transparent' : GLASS_SHEET.border,
        borderWidth: flat ? 0 : 1,
        borderRadius: flat ? 0 : 14,
        padding: flat ? 0 : 12,
        marginVertical: flat ? 0 : 8,
        gap: compact ? 8 : 12,
      }}
    >
      {collapsible ? (
        <TouchTarget
          slop={{ top: 12, bottom: 12 }}
          onPress={() => setOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={open ? m.hideRules : m.showRules}
          accessibilityState={{ expanded: open }}
          aria-expanded={open}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
            {heading}
            {!open ? (
              <Text style={{ fontSize: 12, fontWeight: '700', color: GLASS_SHEET.text }}>
                {summary}
              </Text>
            ) : null}
          </View>
          <Text style={{ fontSize: 12, fontWeight: '800', color: GLASS_SHEET.text3 }}>
            {open ? '▴' : '▾'}
          </Text>
        </TouchTarget>
      ) : flat || compact ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          {heading}
          <TouchTarget
            slop={{ top: 10, bottom: 10, left: 10 }}
            onPress={() => setPresetsOpen((v) => !v)}
            testID="toggle-rule-presets"
            accessibilityRole="button"
            accessibilityLabel={(presetsOpen ? m.hide : m.show)(t.rulePresetsLabel)}
            accessibilityState={{ expanded: presetsOpen }}
            aria-expanded={presetsOpen}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Text style={{ fontSize: 11, fontWeight: '700', color: GLASS_SHEET.text3 }}>
              {`${t.rulePresetsLabel} ${presetsOpen ? '▴' : '▾'}`}
            </Text>
          </TouchTarget>
        </View>
      ) : (
        heading
      )}

      {open ? (
        <>
          {presetsOpen ? (
            <Row label={t.rulePresetsLabel}>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={t.rulePresetsLabel}
                style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}
              >
                {presetOptions.map((opt, index) => {
                  const active = activePreset === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      disabled={disabled}
                      testID={`rule-preset-${opt.value}`}
                      onPress={() => set(presetRulePatch(opt.value))}
                      accessibilityRole="radio"
                      accessibilityLabel={m.labelled(t.rulePresetsLabel, opt.label)}
                      accessibilityState={{ selected: active, checked: active, disabled }}
                      aria-checked={active}
                      tabIndex={
                        !disabled && (active || (activePreset === null && index === 0)) ? 0 : -1
                      }
                      style={({ pressed }) => ruleChipStyle(active, pressed, disabled)}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: active ? '800' : '600',
                          color: active ? MENU.goldInk : GLASS_SHEET.text,
                        }}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Row>
          ) : null}
          <Row label={m.minFaan}>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={m.minFaan}
              style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}
            >
              {FAAN_OPTIONS.map((n) => {
                const active = rules.faanMin === n;
                return (
                  <Pressable
                    key={n}
                    disabled={disabled}
                    onPress={() => set({ faanMin: n })}
                    accessibilityRole="radio"
                    accessibilityLabel={m.labelled(m.minFaan, n)}
                    accessibilityState={{ selected: active, checked: active, disabled }}
                    aria-checked={active}
                    tabIndex={!disabled && active ? 0 : -1}
                    style={({ pressed }) => ruleChipStyle(active, pressed, disabled, 12)}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: active ? '800' : '600',
                        color: active ? MENU.goldInk : GLASS_SHEET.text,
                      }}
                    >
                      {n}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Row>

          <ToggleRow
            label={m.noTurnTimer + m.note('∞')}
            value={turnTimerOff}
            onChange={(v) => set({ turnTimeoutMs: v ? TURN_TIMER_OFF : TURN_TIMER_DEFAULT_MS })}
            disabled={disabled}
          />

          {hideDisabledTimeout && turnTimerOff ? null : (
            <SecondsInput
              key={turnTimerOff ? TURN_TIMER_DEFAULT_MS : rules.turnTimeoutMs}
              label={m.turnTimeout}
              disabled={disabled || turnTimerOff}
              ms={turnTimerOff ? TURN_TIMER_DEFAULT_MS : rules.turnTimeoutMs}
              min={5}
              max={120}
              onCommit={(ms) => set({ turnTimeoutMs: ms })}
            />
          )}

          {compact ? (
            <TouchTarget
              slop={{ top: 5, bottom: 5 }}
              onPress={() => setAdvancedOpen((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={advancedOpen ? m.hideLengthAndPayout : m.lengthAndPayout}
              accessibilityState={{ expanded: advancedOpen }}
              aria-expanded={advancedOpen}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                paddingVertical: 2,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: GLASS_SHEET.text3 }}>
                {m.matchLengths[activeLength]} · {m.payoutModes[activePayout]} ·{' '}
                {faanCap === null ? m.noCap : m.cap(faanCap)}
              </Text>
              <Text style={{ fontSize: 11, fontWeight: '800', color: GLASS_SHEET.text3 }}>
                {advancedOpen ? '▴' : '▾'}
              </Text>
            </TouchTarget>
          ) : null}

          {advancedOpen ? (
            <>
              <Row label={m.matchLength}>
                <ChipRadioGroup
                  groupLabel={m.matchLength}
                  options={MATCH_LENGTHS.map((value) => ({
                    value,
                    label: m.matchLengths[value],
                  }))}
                  value={activeLength}
                  disabled={disabled}
                  onSelect={(matchLength) => set({ matchLength })}
                />
              </Row>

              <Row label={m.payout}>
                <ChipRadioGroup
                  groupLabel={m.payoutMode}
                  options={PAYOUT_MODES.map((value) => ({ value, label: m.payoutModes[value] }))}
                  value={activePayout}
                  disabled={disabled}
                  onSelect={(payoutMode) => set({ payoutMode })}
                />
              </Row>

              <Row label={m.faanCap}>
                <ChipRadioGroup
                  groupLabel={m.faanCap}
                  options={FAAN_CAPS.map((value) => ({
                    value,
                    label: value === FAAN_UNCAPPED ? m.noCap : String(value),
                  }))}
                  value={faanCap ?? FAAN_UNCAPPED}
                  disabled={disabled}
                  onSelect={(faanMax) => set({ faanMax })}
                />
              </Row>

              <ToggleRow
                label={t.extendedYakuLabel}
                value={activeExtendedYaku}
                onChange={(extendedYaku) => set({ extendedYaku })}
                disabled={disabled}
              />
            </>
          ) : null}

          {!isHost && (
            <Text style={{ fontSize: 11, color: GLASS_SHEET.text3, opacity: 0.8, marginTop: 4 }}>
              {m.onlyHostRules}
            </Text>
          )}
        </>
      ) : null}
    </View>
  );
}

function ChipRadioGroup<T extends string | number>({
  groupLabel,
  options,
  value,
  disabled,
  onSelect,
}: {
  groupLabel: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  disabled: boolean;
  onSelect: (v: T) => void;
}) {
  const { m } = useI18n();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={groupLabel}
      style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={String(opt.value)}
            disabled={disabled}
            onPress={() => onSelect(opt.value)}
            accessibilityRole="radio"
            accessibilityLabel={m.labelled(groupLabel, opt.label)}
            accessibilityState={{ selected: active, checked: active, disabled }}
            aria-checked={active}
            tabIndex={!disabled && active ? 0 : -1}
            style={({ pressed }) => ruleChipStyle(active, pressed, disabled)}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: active ? '800' : '600',
                color: active ? MENU.goldInk : GLASS_SHEET.text,
              }}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <Text style={{ width: 140, fontSize: 13, color: GLASS_SHEET.text }}>{label}</Text>
      <View style={{ flex: 1, minWidth: 120 }}>{children}</View>
    </View>
  );
}

function ToggleRow({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled: boolean;
}) {
  return (
    <TouchSwitch
      compact
      value={value}
      onChange={onChange}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      {...glassSwitchProps()}
    >
      <Text style={{ flex: 1, fontSize: 13, color: GLASS_SHEET.text }}>{label}</Text>
    </TouchSwitch>
  );
}

interface SecondsInputProps {
  label: string;
  disabled: boolean;
  ms: number;
  min: number;
  max: number;
  onCommit: (ms: number) => void;
}

function SecondsInput({ label, disabled, ms, min, max, onCommit }: SecondsInputProps) {
  const { m } = useI18n();
  const [draft, setDraft] = useState(() => String(ms / 1000));

  const commit = () => {
    // Phone keypads in many regions offer a decimal comma instead of a point.
    const parsed = Number(draft.replace(',', '.'));
    const clamped = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : min;
    const roundedMs = Math.round(clamped * 1000);
    setDraft(String(roundedMs / 1000));
    if (roundedMs !== ms) onCommit(roundedMs);
  };

  return (
    <Row label={label}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onBlur={commit}
          editable={!disabled}
          aria-disabled={disabled || undefined}
          accessibilityState={{ disabled }}
          keyboardType="decimal-pad"
          // The Text label sits as a sibling, not a `labelFor` parent —
          // screen readers and Playwright's `getByLabel` wouldn't pick
          // it up without an explicit `accessibilityLabel`. Without
          // this, an agent driving the rule panel has to fall back to
          // positional selectors (`nth(0)`) which break when the
          // panel grows new fields. The label gets the unit suffix
          // ("seconds") to disambiguate from any future ms-input.
          accessibilityLabel={label + m.note(m.seconds)}
          testID="turn-timeout-seconds"
          style={{
            // Wide enough for the longest value, such as 119.999.
            width: 76,
            paddingVertical: 6,
            paddingHorizontal: 8,
            borderRadius: 6,
            borderColor: GLASS_SHEET.border,
            borderWidth: 1,
            backgroundColor: MENU.glassSolid,
            color: GLASS_SHEET.text,
            fontSize: 13,
            opacity: disabled ? 0.5 : 1,
          }}
        />
        <Text style={{ fontSize: 13, color: GLASS_SHEET.text3 }}>{m.seconds}</Text>
      </View>
    </Row>
  );
}
