import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { TouchTarget } from '../TouchTarget';
import { COLORS } from '../colors';

export type SortMode = 'suit' | 'num' | 'manual';

interface SortPickerProps {
  mode: SortMode;
  onChange: (m: SortMode) => void;
  /** Landscape mobile collapses the 3-button segmented picker into a
   *  single cycle button — saves ~120 px of horizontal room in the
   *  bottom row so the hand sits on a single line at 393 px tall.
   *  Tapping rotates through suit → num → manual → suit. */
  compact?: boolean;
  /** Portrait mobile uses the segmented picker but with shrunk
   *  paddings + a smaller font so the YOUR TURN pill can fit on the
   *  same row at a 393-px viewport. Mutually exclusive with
   *  `compact` (which collapses to a single cycle button instead);
   *  passing both selects `compact`. */
  slim?: boolean;
}

const ORDER: readonly SortMode[] = ['suit', 'num', 'manual'];

/**
 * Three-way segmented picker for the user's hand sort mode. In
 * 'manual' mode `HandTile`'s long-press / movement gesture writes
 * through `useGame.setManualOrder`; in 'suit' / 'number' mode the
 * engine order is sorted client-side before render. The `compact`
 * variant collapses the segmented picker to a single cycle button —
 * see `MobileShell.tsx`'s landscape branch.
 */
export function SortPicker({ mode, onChange, compact = false, slim = false }: SortPickerProps) {
  const { m } = useI18n();
  if (compact) {
    const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length] ?? 'suit';
    return (
      <TouchTarget
        slop={{ top: 8, bottom: 8 }}
        accessibilityRole="button"
        accessibilityLabel={m.sortCycle(m.sort[mode])}
        onPress={() => onChange(next)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingVertical: 6,
          paddingHorizontal: 10,
          borderRadius: 8,
          backgroundColor: pressed ? COLORS.creamLow : COLORS.paperHi,
          borderColor: COLORS.hairline,
          borderWidth: 1,
        })}
      >
        <Text style={{ fontSize: 11, fontWeight: '700', color: COLORS.ink, letterSpacing: 0.4 }}>
          ⇅
        </Text>
        <Text
          style={{
            fontSize: 11,
            fontWeight: '800',
            color: COLORS.red,
            letterSpacing: 0.4,
          }}
        >
          {m.sort[mode].toUpperCase()}
        </Text>
      </TouchTarget>
    );
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: COLORS.paperHi,
        borderColor: COLORS.hairline,
        borderWidth: 1,
        borderRadius: 8,
        padding: 2,
      }}
    >
      {ORDER.map((o) => {
        const active = mode === o;
        return (
          <TouchTarget
            key={o}
            slop={{ top: 11, bottom: 11 }}
            onPress={() => onChange(o)}
            accessibilityRole="button"
            accessibilityLabel={m.sortBy(m.sort[o])}
            accessibilityState={{ selected: active }}
            aria-pressed={active}
            style={({ pressed }) => ({
              paddingVertical: slim ? 4 : 6,
              paddingHorizontal: slim ? 7 : 12,
              borderRadius: 6,
              backgroundColor: active
                ? COLORS.accentSalmonSwatch
                : pressed
                  ? COLORS.creamLow
                  : 'transparent',
            })}
          >
            <Text
              style={{
                fontSize: slim ? 10 : 11,
                fontWeight: active ? '800' : '600',
                color: active ? COLORS.red : COLORS.ink,
                letterSpacing: 0.4,
              }}
            >
              {m.sort[o].toUpperCase()}
            </Text>
          </TouchTarget>
        );
      })}
    </View>
  );
}
