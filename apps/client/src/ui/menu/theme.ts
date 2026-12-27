import { Platform, type TextStyle, type ViewStyle } from 'react-native';

export {
  CLASSIC_PAGE_BG,
  MENU,
  type PageChrome,
  type PageSurface,
  pageChrome,
  pageSurface,
} from './palette';

import { MENU } from './palette';

/** Style keys that only exist on the web (RN-web forwards them to
 *  CSS; native ignores). Returns `{}` off-web so callers can spread. */
export function webStyle(style: Record<string, unknown>): ViewStyle {
  return Platform.OS === 'web' ? (style as ViewStyle) : {};
}

export interface GlassOptions {
  quiet?: boolean;
  radius?: number;
  /** Skip the drop shadow (nested panels). */
  flat?: boolean;
}

const SERIF_FONT = Platform.OS === 'web' ? "Georgia, 'Noto Serif TC', serif" : 'serif';
const SANS_FONT =
  Platform.OS === 'web'
    ? "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    : undefined;
const sansFontStyle: TextStyle = SANS_FONT ? { fontFamily: SANS_FONT } : {};

/** Control font weight: 650 on web variable/system fonts, 600 on native. */
export const CONTROL_WEIGHT = (Platform.OS === 'web' ? '650' : '600') as TextStyle['fontWeight'];

/**
 * Dark lacquer panel recipe: translucent jade lacquer, restrained 8px
 * backdrop blur on web, 1px ivory hairline, soft shadow. Native has no
 * backdrop-filter, so it uses a more opaque ground to keep text legible.
 */
export function glass({ quiet = false, radius = 16, flat = false }: GlassOptions = {}): ViewStyle {
  const web = Platform.OS === 'web';
  return {
    backgroundColor: web
      ? quiet
        ? MENU.glassQuiet
        : MENU.glassBg
      : quiet
        ? 'rgba(12,25,21,0.88)'
        : 'rgba(12,25,21,0.94)',
    borderWidth: 1,
    borderColor: MENU.hairline,
    borderRadius: radius,
    ...(flat ? {} : { boxShadow: quiet ? MENU.shadowSoft : MENU.shadow }),
    ...webStyle({
      backdropFilter: 'blur(8px) saturate(115%)',
      WebkitBackdropFilter: 'blur(8px) saturate(115%)',
    }),
  };
}

/** 160 ms transform/filter transition (web only). */
export const HOVER_TRANSITION = webStyle({
  transitionProperty: 'transform, filter, background-color, border-color',
  transitionDuration: '160ms',
  transitionTimingFunction: 'ease-out',
});

export const TYPE = {
  /** Small uppercase section label — 11px / 600 / 1.8px tracking. */
  label: {
    ...sansFontStyle,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.8,
    textTransform: 'uppercase',
    color: MENU.text2,
  } as TextStyle,
  body: {
    ...sansFontStyle,
    fontSize: 14,
    lineHeight: 20,
    color: MENU.text2,
    fontWeight: '500',
  } as TextStyle,
  small: {
    ...sansFontStyle,
    fontSize: 12,
    lineHeight: 16,
    color: MENU.text3,
    fontWeight: '500',
  } as TextStyle,
  cardTitle: {
    ...sansFontStyle,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    color: MENU.text,
  } as TextStyle,
  cardSubtitle: {
    ...sansFontStyle,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    color: MENU.text2,
  } as TextStyle,
  sans: sansFontStyle,
  serif: { fontFamily: SERIF_FONT, fontWeight: '700' } as TextStyle,
  mono: {
    // The app ships no mono face, so name the system stacks explicitly:
    // a bare `'JetBrains Mono'` falls back to the browser default (a
    // serif) when it isn't installed.
    fontFamily:
      Platform.OS === 'web'
        ? "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
        : 'monospace',
  } as TextStyle,
};

/** Display serif heading style at a given size. */
export function heading(size: number): TextStyle {
  return {
    fontFamily: SERIF_FONT,
    fontSize: size,
    lineHeight: Math.round(size * 1.04),
    fontWeight: '700',
    letterSpacing: size >= 40 ? -0.6 : size >= 28 ? -0.3 : -0.1,
    color: MENU.text,
  };
}
