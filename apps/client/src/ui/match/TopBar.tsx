import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { MenuIcon, WatchIcon } from '../menu/icons';
import { glass, MENU } from '../menu/theme';
import { GLASS_SHEET } from './sheetTheme';

interface TopBarProps {
  matchCode: string | null;
  viewers: number | null;
  /** Opens the bottom-sheet menu containing Settings / Game log /
   *  Tile reference / Leave. Wired by `Match.tsx`. */
  onOpenMenu: () => void;
  /** Whether the ☰ menu is currently open. Drives the pressed /
   *  "latched" tint on the trigger so a docked panel (desktop's
   *  right-anchored `<MenuSidePanel>`) reads as being toggled from
   *  this button. Optional — mobile callers that use the bottom-
   *  sheet pattern can omit it. */
  menuOpen?: boolean;
}

export function ViewerCount({ viewers }: { viewers: number | null }) {
  const { m } = useI18n();
  if (!viewers || viewers < 1) return null;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={m.watchers(viewers)}
      style={{ flexDirection: 'row', gap: 3, alignItems: 'center' }}
    >
      <WatchIcon color={MENU.text2} />
      <Text style={{ fontSize: 11, fontWeight: '700', color: MENU.text2 }}>{viewers}</Text>
    </View>
  );
}

/** The desktop trigger shares its background with the room code. */
export function MatchMenuButton({
  onPress,
  expanded,
}: {
  onPress: () => void;
  expanded?: boolean;
}) {
  const { m } = useI18n();
  return (
    <Pressable
      testID="open-menu"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={m.openMenu}
      {...(expanded !== undefined
        ? { 'aria-expanded': expanded, accessibilityState: { expanded } }
        : {})}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        ...(expanded === undefined ? glass({ radius: 12 }) : { borderRadius: 10 }),
        ...(expanded
          ? { backgroundColor: MENU.goldTint, borderColor: MENU.goldEdge }
          : pressed
            ? { backgroundColor: MENU.fillHi }
            : null),
      })}
    >
      <MenuIcon color={expanded ? MENU.gold : MENU.text} />
    </Pressable>
  );
}

export function TopBar({ matchCode, viewers, onOpenMenu, menuOpen = false }: TopBarProps) {
  const { m } = useI18n();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingLeft: 10,
        ...glass({ radius: 12 }),
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <View
          style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: GLASS_SHEET.success }}
        />
        <Text style={{ fontSize: 10, fontWeight: '800', color: MENU.text, letterSpacing: 0.4 }}>
          {m.live.toUpperCase()}
        </Text>
        {matchCode ? (
          <Text style={{ fontSize: 11, fontWeight: '800', color: MENU.gold, letterSpacing: 1.2 }}>
            {matchCode === 'SOLO' ? m.solo.toUpperCase() : `#${matchCode}`}
          </Text>
        ) : null}
      </View>
      <ViewerCount viewers={viewers} />
      <MatchMenuButton onPress={onOpenMenu} expanded={menuOpen} />
    </View>
  );
}
