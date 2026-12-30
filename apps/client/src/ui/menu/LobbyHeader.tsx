import { useRef, useState } from 'react';
import { Platform, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { computeInitials } from '../../util';
import { APP_NAME } from '../pageTitle';
import { TouchTarget } from '../TouchTarget';
import { CheckIcon, EditIcon } from './icons';
import { glass, heading, MENU, TYPE } from './theme';
import { useMenuOccluder } from './useMenuOccluder';

/**
 * Lobby chrome shared by the phone + desktop layouts: the title block
 * (uppercase "Hong Kong Mahjong" label, tight display heading, 麻將
 * mark, one-line tagline) and the identity pill (avatar initials +
 * editable display name + EDIT / DONE toggle).
 */

interface TitleBlockProps {
  size?: 'lg' | 'md' | 'sm';
  align?: 'center' | 'left';
  /** Show the one-line tagline under the heading. */
  tagline?: boolean;
}

const HEADING_SIZE = { lg: 52, md: 32, sm: 21 } as const;

/**
 * Beside the cards on a sideways phone, the title column is 30% of the page
 * and holds the title and its seal at full size only from 798 px. Below 640 px
 * the title has a line to itself. The wider serif that stands in for Georgia
 * (DejaVu Serif) sets the width.
 */
function isTightColumn(size: 'lg' | 'md' | 'sm', viewportWidth: number): boolean {
  return size === 'sm' && viewportWidth >= 640 && viewportWidth < 798;
}

/**
 * Legibility for the title copy: the hero is laid out *below* the
 * measured title block (`HeroBandSlot`) and the drift field keeps out
 * from under it, so the ground behind the copy is the void; a shadow
 * under every line covers the exception (a font swap mid-relayout). No
 * scrim — a gradient block behind the copy read as a rectangle on
 * desktop and darkened the rack's top rows on phones (round-2 critic).
 */
const TITLE_SHADOW = {
  textShadowColor: 'rgba(11,21,18,0.55)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 10,
} as const;

export function TitleBlock({ size = 'lg', align = 'center', tagline = true }: TitleBlockProps) {
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  // Leave space for the seal even on a 320 px handset.
  const h = Math.min(
    HEADING_SIZE[size],
    Math.floor((width - 72) / 8.8),
    // An upright phone has 24 px of page padding, and the seal takes 29 more.
    // DejaVu Serif, the widest stand-in for Georgia, sets the title 9.65 px wide
    // per px of size, less 4 px of letter spacing.
    size === 'md' ? Math.floor((width - 49) / 9.65) : Number.POSITIVE_INFINITY,
  );
  const tight = isTightColumn(size, width);
  const mark = size === 'lg' ? 16 : size === 'md' ? 13 : 10;
  const center = align === 'center';
  // Solid occluder: the 3D drift field fades out under the heading.
  const occluder = useMenuOccluder('solid');
  return (
    <View
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      style={{
        alignSelf: center ? 'center' : 'flex-start',
        alignItems: center ? 'center' : 'flex-start',
        maxWidth: '100%',
        gap: size === 'lg' ? 6 : size === 'md' ? 3 : 5,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {center ? <View style={{ width: 26, height: 1, backgroundColor: MENU.goldEdge }} /> : null}
        <Text style={[TYPE.label, TITLE_SHADOW, { color: MENU.goldHi }]}>{t.appEyebrow}</Text>
        <View style={{ width: 26, height: 1, backgroundColor: MENU.goldEdge }} />
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: size === 'lg' ? 14 : 8,
          justifyContent: center ? 'center' : 'flex-start',
        }}
      >
        <Text
          accessibilityRole="header"
          // RN-Web maps `accessibilityRole="header"` to an `<h1>` so
          // `getByRole('heading', { name: 'Modern Mahjong' })` resolves.
          style={[
            heading(h),
            TITLE_SHADOW,
            { flexShrink: 1, lineHeight: Math.round(h * 1.15) },
            // The line keeps its height, so nothing below it moves.
            tight ? { fontSize: 19, letterSpacing: -0.3 } : null,
            center ? { textAlign: 'center' } : null,
          ]}
        >
          {APP_NAME}
        </Text>
        <View
          aria-hidden
          style={{
            paddingHorizontal: 3,
            paddingVertical: 2,
            borderRadius: 4,
            borderWidth: 1,
            borderColor: 'rgba(245,239,224,0.32)',
            backgroundColor: MENU.red,
          }}
        >
          <Text
            style={[
              TYPE.serif,
              { fontSize: mark, lineHeight: mark + 1, color: MENU.ivory, textAlign: 'center' },
            ]}
          >
            {'麻\n將'}
          </Text>
        </View>
      </View>
      {tagline ? (
        <Text
          style={[
            TYPE.body,
            TITLE_SHADOW,
            {
              fontSize: size === 'lg' ? 14 : 11.5,
              lineHeight: size === 'lg' ? 20 : 15,
              maxWidth: 520,
              textAlign: center ? 'center' : 'left',
            },
          ]}
        >
          {t.appTagline}
        </Text>
      ) : null}
    </View>
  );
}

interface IdentityPillProps {
  name: string;
  onChangeName: (v: string) => void;
  /** Tighter paddings for the phone app bar. */
  compact?: boolean;
  /** Grow to fill the row (phone app bar). */
  grow?: boolean;
}

/**
 * Avatar + editable display name. The EDIT / DONE control focuses or
 * blurs the input; `onMouseDown` preventDefault keeps a mousedown on
 * the button from blurring the input before `onPress` reads focus.
 */
export function IdentityPill({
  name,
  onChangeName,
  compact = false,
  grow = false,
}: IdentityPillProps) {
  const { t } = useI18n();
  const initials = computeInitials(name);
  const inputRef = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const webBlurGuard: { onMouseDown?: (e: { preventDefault?: () => void }) => void } =
    Platform.OS === 'web' ? { onMouseDown: (e) => e?.preventDefault?.() } : {};
  const onToggle = () => {
    if (inputRef.current?.isFocused()) inputRef.current.blur();
    else inputRef.current?.focus();
  };
  const avatar = 30;
  // Glass occluder: the pill is small, so a drift tile straddling it
  // would read as a smudge behind the name.
  const occluder = useMenuOccluder('glass');
  return (
    <View
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      style={{
        ...glass({ quiet: true, radius: 999, flat: true }),
        borderColor: focused ? MENU.goldEdge : MENU.hairline,
        flexDirection: 'row',
        alignItems: 'center',
        gap: compact ? 5 : 8,
        paddingVertical: 4,
        minHeight: 44,
        paddingLeft: 4,
        paddingRight: 6,
        ...(grow ? { flex: 1, minWidth: 0 } : { minWidth: compact ? 180 : 220 }),
      }}
    >
      <View
        style={{
          width: avatar,
          height: avatar,
          borderRadius: 999,
          backgroundColor: MENU.goldTint,
          borderWidth: 1,
          borderColor: MENU.goldEdge,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          style={[
            TYPE.sans,
            { color: MENU.goldHi, fontWeight: '700', fontSize: compact ? 10 : 11 },
          ]}
        >
          {initials}
        </Text>
      </View>
      <TextInput
        ref={inputRef}
        value={name}
        maxLength={32}
        returnKeyType="done"
        onChangeText={onChangeName}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={t.displayName}
        placeholderTextColor={MENU.text3}
        accessibilityLabel={t.displayName}
        style={[
          TYPE.sans,
          {
            fontSize: focused && Platform.OS === 'web' ? 16 : 13,
            fontWeight: '600',
            color: MENU.text,
            flex: 1,
            minWidth: 0,
            // Takes taps over the pill's full height. The margins give back
            // what that and the room for the focus ring add to the layout.
            height: 44,
            marginVertical: -5,
            paddingVertical: 0,
            paddingHorizontal: 4,
            marginHorizontal: -4,
            ...(Platform.OS === 'web'
              ? {
                  // The page's focus ring, inside the box and without its dark
                  // surround, which would lie over the pill's edge and the avatar.
                  outlineOffset: -4,
                  clipPath: 'inset(0)',
                  ...(!focused ? { textOverflow: 'ellipsis' } : {}),
                }
              : {}),
          },
        ]}
      />
      <TouchTarget
        // 32 px and drawn after the name: fills the gap beside it and the
        // pill's edge, which makes 44 px each way.
        slop={{ top: 6, bottom: 6, left: 5, right: 7 }}
        {...webBlurGuard}
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={focused ? t.doneEditingName : t.editDisplayName}
        style={({ pressed }) => ({
          backgroundColor: focused ? MENU.gold : pressed ? MENU.fillHi : MENU.fill,
          borderRadius: 999,
          paddingHorizontal: compact ? 0 : 10,
          minWidth: 32,
          minHeight: 32,
          alignItems: 'center',
          justifyContent: 'center',
        })}
      >
        {compact ? (
          focused ? (
            <CheckIcon size={16} color={MENU.goldInk} />
          ) : (
            <EditIcon size={16} color={MENU.text2} />
          )
        ) : (
          <Text
            style={[
              TYPE.sans,
              {
                fontSize: 11,
                fontWeight: '700',
                color: focused ? MENU.goldInk : MENU.text2,
                letterSpacing: 1.0,
              },
            ]}
          >
            {focused ? t.done : t.edit}
          </Text>
        )}
      </TouchTarget>
    </View>
  );
}

/** Small serif 麻 brand chip for app bars. */
export function BrandMark({ size = 30 }: { size?: number }) {
  const occluder = useMenuOccluder('solid');
  return (
    <View
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      style={{
        width: size,
        height: size * 1.3,
        borderRadius: size * 0.22,
        backgroundColor: MENU.ivory,
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0px 3px 10px rgba(0,0,0,0.26)',
      }}
    >
      <Text
        style={[TYPE.serif, { fontSize: size * 0.68, lineHeight: size * 0.8, color: MENU.red }]}
      >
        麻
      </Text>
    </View>
  );
}
