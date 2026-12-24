import {
  FAAN_OPTIONS,
  FAAN_UNCAPPED,
  type MatchLength,
  type PayoutMode,
  faanCapOf,
} from '@mahjong/game-logic';
import type { Action, RuleConfig } from '@mahjong/protocol';
import { createContext, useContext, useState } from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';
import { useI18n } from '../i18n';
import { useGame } from '../state/game';
import { COLORS, SWITCH_TRACK } from './colors';
import {
  RULE_PRESETS,
  type RulePresetId,
  matchingPresetId,
  presetRulePatch,
} from './match/rulePresets';
import { GLASS_SWITCH, glassSwitchProps } from './match/sheetTheme';

interface RulePanelProps {
  rules: RuleConfig;
  isHost: boolean;
  onAction: (a: Action) => void;
  /** `paper` (default) is the classic cream card; `glass` is the dark
   *  translucent surface the Three.js HUD uses. Logic is identical. */
  theme?: RulePanelTheme;
  /** Glass only: start collapsed to a one-line summary with a
   *  disclosure (keeps the between-hand result card short on phones). */
  collapsible?: boolean;
  /** Glass lobby: omit outer card box so it sits inside a shared GlassPanel. */
  flat?: boolean;
  /** Glass lobby: tighten vertical row gap. */
  compact?: boolean;
  /** Glass lobby (phone landscape): hide disabled timeout input when unlimited. */
  hideDisabledTimeout?: boolean;
}

export type RulePanelTheme = 'paper' | 'glass';

interface RulePalette {
  bg: string;
  border: string;
  heading: string;
  label: string;
  hint: string;
  chipActiveBg: string;
  chipActiveBorder: string;
  chipActiveFg: string;
  chipBg: string;
  chipPressedBg: string;
  chipBorder: string;
  chipFg: string;
  inputBg: string;
  inputBorder: string;
  inputFg: string;
  track: { false: string; true: string };
  /** Glass surfaces take the settings sheet's switch (`glassSwitchProps`). */
  glass: boolean;
}

const PALETTES: Record<RulePanelTheme, RulePalette> = {
  paper: {
    bg: COLORS.paper,
    border: COLORS.hairline,
    heading: COLORS.ink,
    label: COLORS.ink,
    hint: COLORS.ink3,
    chipActiveBg: COLORS.accentSalmonSwatch,
    chipActiveBorder: COLORS.red,
    chipActiveFg: COLORS.red,
    chipBg: 'white',
    chipPressedBg: COLORS.creamLow,
    chipBorder: COLORS.hairline,
    chipFg: COLORS.ink,
    inputBg: COLORS.paperHi,
    inputBorder: COLORS.hairline,
    inputFg: COLORS.ink,
    track: SWITCH_TRACK,
    glass: false,
  },
  glass: {
    bg: 'rgba(255,255,255,0.045)',
    border: 'rgba(255,255,255,0.1)',
    heading: 'rgba(255,255,255,0.62)',
    label: 'rgba(255,255,255,0.86)',
    hint: 'rgba(255,255,255,0.55)',
    chipActiveBg: '#d8a85a',
    chipActiveBorder: 'rgba(255,235,190,0.55)',
    chipActiveFg: '#2a2418',
    chipBg: 'rgba(255,255,255,0.05)',
    chipPressedBg: 'rgba(216,168,90,0.22)',
    chipBorder: 'rgba(216,168,90,0.4)',
    chipFg: 'rgba(255,255,255,0.9)',
    inputBg: 'rgba(0,0,0,0.3)',
    inputBorder: 'rgba(255,255,255,0.16)',
    inputFg: 'rgba(255,255,255,0.92)',
    track: { false: GLASS_SWITCH.trackOff, true: GLASS_SWITCH.track },
    glass: true,
  },
};

const PaletteContext = createContext<RulePalette>(PALETTES.paper);

const TURN_TIMER_OFF = 0;
const TURN_TIMER_DEFAULT_MS = 20_000;

const MATCH_LENGTH_OPTIONS: ReadonlyArray<{ value: MatchLength; label: string }> = [
  { value: 'endless', label: 'Endless' },
  { value: 'east', label: 'East (4)' },
  { value: 'full', label: '4-Wind' },
];

const PAYOUT_MODE_OPTIONS: ReadonlyArray<{ value: PayoutMode; label: string }> = [
  { value: 'linear', label: 'Linear' },
  { value: 'hk-exponential', label: 'HK 2^faan' },
];

const FAAN_CAP_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: FAAN_UNCAPPED, label: 'No cap' },
  { value: 8, label: '8' },
  { value: 10, label: '10' },
  { value: 13, label: '13' },
];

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
  theme = 'paper',
  collapsible = false,
  flat = false,
  compact = false,
  hideDisabledTimeout = false,
}: RulePanelProps) {
  const pal = PALETTES[theme];
  const { t } = useI18n();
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
    (p) => ({
      value: p.id,
      label:
        p.id === 'casual'
          ? t.presetCasual
          : p.id === 'classic-3faan'
            ? t.presetClassic3Faan
            : p.id === 'competitive-east'
              ? t.presetCompetitiveEast
              : t.presetFull4Wind,
    }),
  );

  const glass = theme === 'glass';
  const extraParts: string[] = [];
  if (activeLength !== 'endless') {
    extraParts.push(activeLength === 'east' ? 'East (4)' : '4-Wind');
  }
  if (activePayout === 'hk-exponential') extraParts.push('HK 2^faan');
  if (faanCap !== null) extraParts.push(`cap ${faanCap}`);
  if (activeExtendedYaku) extraParts.push('Extended yaku');
  const summary = `Min ${rules.faanMin} faan · ${
    turnTimerOff ? 'no timer' : `${Math.round(rules.turnTimeoutMs / 1000)} s turns`
  }${extraParts.length > 0 ? ` · ${extraParts.join(' · ')}` : ''}`;
  const heading = glass ? (
    <Text
      style={{
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 2,
        textTransform: 'uppercase',
        color: pal.heading,
      }}
    >
      Rules
    </Text>
  ) : (
    <Text style={{ fontSize: 13, fontWeight: '700', color: pal.heading, opacity: 0.85 }}>
      Rules
    </Text>
  );

  return (
    <PaletteContext.Provider value={pal}>
      <View
        style={{
          backgroundColor: flat ? 'transparent' : pal.bg,
          borderColor: flat ? 'transparent' : pal.border,
          borderWidth: flat ? 0 : 1,
          borderRadius: flat ? 0 : glass ? 14 : 8,
          padding: flat ? 0 : glass ? 12 : 14,
          marginVertical: flat ? 0 : glass ? 8 : 12,
          gap: compact ? 8 : 12,
        }}
      >
        {collapsible ? (
          <Pressable
            onPress={() => setOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={open ? 'Hide rules' : 'Show rules'}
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
                <Text style={{ fontSize: 12, fontWeight: '700', color: pal.label }}>{summary}</Text>
              ) : null}
            </View>
            <Text style={{ fontSize: 12, fontWeight: '800', color: pal.hint }}>
              {open ? '▴' : '▾'}
            </Text>
          </Pressable>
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
            <Pressable
              onPress={() => setPresetsOpen((v) => !v)}
              testID="toggle-rule-presets"
              accessibilityRole="button"
              accessibilityLabel={
                presetsOpen ? `Hide ${t.rulePresetsLabel}` : `Show ${t.rulePresetsLabel}`
              }
              accessibilityState={{ expanded: presetsOpen }}
              aria-expanded={presetsOpen}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Text style={{ fontSize: 11, fontWeight: '700', color: pal.hint }}>
                {`${t.rulePresetsLabel} ${presetsOpen ? '▴' : '▾'}`}
              </Text>
            </Pressable>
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
                  {presetOptions.map((opt) => {
                    const active = activePreset === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        disabled={disabled}
                        testID={`rule-preset-${opt.value}`}
                        onPress={() => set(presetRulePatch(opt.value))}
                        accessibilityRole="radio"
                        accessibilityLabel={`${t.rulePresetsLabel}: ${opt.label}`}
                        accessibilityState={{ selected: active, checked: active, disabled }}
                        aria-checked={active}
                        style={({ pressed }) => ({
                          borderWidth: 1,
                          borderColor: active ? pal.chipActiveBorder : pal.chipBorder,
                          backgroundColor: active
                            ? pal.chipActiveBg
                            : pressed && !disabled
                              ? pal.chipPressedBg
                              : pal.chipBg,
                          borderRadius: 8,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          opacity: disabled ? 0.6 : 1,
                        })}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: active ? '800' : '600',
                            color: active ? pal.chipActiveFg : pal.chipFg,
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
            <Row label="Minimum faan">
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel="Minimum faan"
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
                      accessibilityLabel={`Minimum faan: ${n}`}
                      accessibilityState={{ selected: active, checked: active, disabled }}
                      aria-checked={active}
                      style={({ pressed }) => ({
                        borderWidth: 1,
                        borderColor: active ? pal.chipActiveBorder : pal.chipBorder,
                        backgroundColor: active
                          ? pal.chipActiveBg
                          : pressed && !disabled
                            ? pal.chipPressedBg
                            : pal.chipBg,
                        borderRadius: 8,
                        paddingHorizontal: 12,
                        paddingVertical: 6,
                        opacity: disabled ? 0.6 : 1,
                      })}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: active ? '800' : '600',
                          color: active ? pal.chipActiveFg : pal.chipFg,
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
              label="No turn timer (∞)"
              value={turnTimerOff}
              onChange={(v) => set({ turnTimeoutMs: v ? TURN_TIMER_OFF : TURN_TIMER_DEFAULT_MS })}
              disabled={disabled}
            />

            {hideDisabledTimeout && turnTimerOff ? null : (
              <SecondsInput
                key={turnTimerOff ? TURN_TIMER_DEFAULT_MS : rules.turnTimeoutMs}
                label="Turn timeout"
                disabled={disabled || turnTimerOff}
                ms={turnTimerOff ? TURN_TIMER_DEFAULT_MS : rules.turnTimeoutMs}
                min={5}
                max={120}
                onCommit={(ms) => set({ turnTimeoutMs: ms })}
              />
            )}

            {compact ? (
              <Pressable
                onPress={() => setAdvancedOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel={
                  advancedOpen ? 'Hide match length and payout options' : 'Match length and payout'
                }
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
                <Text style={{ fontSize: 12, fontWeight: '700', color: pal.hint }}>
                  {MATCH_LENGTH_OPTIONS.find((o) => o.value === activeLength)?.label} ·{' '}
                  {PAYOUT_MODE_OPTIONS.find((o) => o.value === activePayout)?.label} ·{' '}
                  {faanCap === null ? 'No cap' : `Cap ${faanCap}`}
                </Text>
                <Text style={{ fontSize: 11, fontWeight: '800', color: pal.hint }}>
                  {advancedOpen ? '▴' : '▾'}
                </Text>
              </Pressable>
            ) : null}

            {advancedOpen ? (
              <>
                <Row label="Match length">
                  <ChipRadioGroup
                    groupLabel="Match length"
                    options={MATCH_LENGTH_OPTIONS}
                    value={activeLength}
                    disabled={disabled}
                    onSelect={(matchLength) => set({ matchLength })}
                  />
                </Row>

                <Row label="Payout">
                  <ChipRadioGroup
                    groupLabel="Payout mode"
                    options={PAYOUT_MODE_OPTIONS}
                    value={activePayout}
                    disabled={disabled}
                    onSelect={(payoutMode) => set({ payoutMode })}
                  />
                </Row>

                <Row label="Faan cap">
                  <ChipRadioGroup
                    groupLabel="Faan cap"
                    options={FAAN_CAP_OPTIONS}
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
              <Text style={{ fontSize: 11, color: pal.hint, opacity: 0.8, marginTop: 4 }}>
                Only the lobby host can change rules.
              </Text>
            )}
          </>
        ) : null}
      </View>
    </PaletteContext.Provider>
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
  const pal = useContext(PaletteContext);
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
            accessibilityLabel={`${groupLabel}: ${opt.label}`}
            accessibilityState={{ selected: active, checked: active, disabled }}
            aria-checked={active}
            style={({ pressed }) => ({
              borderWidth: 1,
              borderColor: active ? pal.chipActiveBorder : pal.chipBorder,
              backgroundColor: active
                ? pal.chipActiveBg
                : pressed && !disabled
                  ? pal.chipPressedBg
                  : pal.chipBg,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 6,
              opacity: disabled ? 0.6 : 1,
            })}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: active ? '800' : '600',
                color: active ? pal.chipActiveFg : pal.chipFg,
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
  const pal = useContext(PaletteContext);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <Text style={{ width: 140, fontSize: 13, color: pal.label }}>{label}</Text>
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
  const pal = useContext(PaletteContext);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ flex: 1, fontSize: 13, color: pal.label }}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={label}
        accessibilityState={{ checked: value, disabled }}
        // Glass: gold track + ivory knob like the settings sheet's rows
        // (RN-web's default on-knob is teal); paper keeps the coral track.
        {...(pal.glass ? glassSwitchProps() : { trackColor: pal.track })}
      />
    </View>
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
  const pal = useContext(PaletteContext);
  const [draft, setDraft] = useState(() => String(Math.round(ms / 1000)));

  const commit = () => {
    const parsed = Number(draft);
    const clamped = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : min;
    setDraft(String(clamped));
    if (clamped * 1000 !== ms) onCommit(clamped * 1000);
  };

  return (
    <Row label={label}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onBlur={commit}
          editable={!disabled}
          keyboardType="numeric"
          // The Text label sits as a sibling, not a `labelFor` parent —
          // screen readers and Playwright's `getByLabel` wouldn't pick
          // it up without an explicit `accessibilityLabel`. Without
          // this, an agent driving the rule panel has to fall back to
          // positional selectors (`nth(0)`) which break when the
          // panel grows new fields. The label gets the unit suffix
          // ("seconds") to disambiguate from any future ms-input.
          accessibilityLabel={`${label} (seconds)`}
          testID="turn-timeout-seconds"
          style={{
            width: 64,
            paddingVertical: 6,
            paddingHorizontal: 8,
            borderRadius: 6,
            borderColor: pal.inputBorder,
            borderWidth: 1,
            backgroundColor: pal.inputBg,
            color: pal.inputFg,
            fontSize: 13,
            opacity: disabled ? 0.5 : 1,
          }}
        />
        <Text style={{ fontSize: 13, color: pal.hint }}>seconds</Text>
      </View>
    </Row>
  );
}
