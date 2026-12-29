import { useEffect, useRef } from 'react';
import { Platform, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { type ThumbSide, useGame } from '../../state/game';
import { THUMB_SIDES } from '../match/settingsOptions';
import { SegmentedControl } from './SegmentedControl';
import { MENU, TYPE } from './theme';

// Turning the mode on or off moves the picker between the page and the dock.
// The new one takes over the keyboard focus that the old one had.
let handOverFocus = false;

/**
 * "One-handed play" with Left, Off and Right across the whole width. Each side
 * is then under its own thumb whichever is chosen, and Off is in reach of both.
 */
export function ThumbSidePicker() {
  const { t } = useI18n();
  const side = useGame((s) => s.settings.thumbSide);
  const setSettings = useGame((s) => s.setSettings);
  const row = useRef<View>(null);

  useEffect(() => {
    if (!handOverFocus) return;
    handOverFocus = false;
    const el = row.current as unknown as HTMLElement | null;
    el?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, []);

  const select = (next: ThumbSide) => {
    if (Platform.OS === 'web' && (next === 'off') !== (side === 'off')) {
      const el = row.current as unknown as HTMLElement | null;
      handOverFocus = el?.contains(document.activeElement) ?? false;
    }
    setSettings({ thumbSide: next });
  };

  return (
    <View ref={row} testID="thumb-side-picker" style={{ gap: 2 }}>
      <Text
        style={[
          TYPE.small,
          { fontSize: 11, lineHeight: 14, textAlign: 'center', color: MENU.text2 },
        ]}
      >
        {t.oneHandedPlay}
      </Text>
      <SegmentedControl<ThumbSide>
        name={t.oneHandedPlay}
        options={THUMB_SIDES.map((value) => ({
          value,
          label: t.thumbSideLabels[value],
          testID: `lobby-thumb-${value}`,
        }))}
        selected={side}
        onSelect={select}
        stretch
        compact
      />
    </View>
  );
}
