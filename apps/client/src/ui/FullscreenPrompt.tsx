import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../i18n';
import { useTutorial } from '../state/tutorial';
import { useRenderer } from '../three/renderer';
import { COLORS } from './colors';
import { FullscreenIcon } from './menu/icons';
import { TouchTarget } from './TouchTarget';
import { useIsLandscape } from './useOrientation';

/**
 * Over the Three.js shells the prompt wears the HUD's glass language —
 * a secondary pill (dark glass, gold-tinted hairline) so the only gold
 * fill on screen stays the primary CTA / active turn. The classic
 * shells keep the original gold chip.
 */
const GLASS_PROMPT = {
  bg: 'rgba(14,20,17,0.78)',
  bgPressed: 'rgba(30,38,33,0.9)',
  border: 'rgba(216,168,90,0.55)',
  fg: 'rgba(255,255,255,0.92)',
  gold: '#d8a85a',
  dismissBg: 'rgba(14,20,17,0.9)',
  // Secondary text that *measures* ≥ 0.62 alpha on screen: the label
  // sits on a translucent pill over a bright felt, and 0.72 on a 0.78
  // pill read as ~0.55 grey to the round-5 critic. A denser pill and
  // 0.84 ink keep it a secondary label that still clears 4.5:1.
  dismissFg: 'rgba(255,255,255,0.84)',
} as const;

/**
 * Surfaces that host the prompt *inline* (the wide lobby's header on a
 * short landscape viewport — 915 × 512 once Android Chrome's URL bar
 * has gone — mounts the desktop layout, whose cards scroll under a
 * fixed corner chip: round-4 critic, "the fullscreen prompt overlaps
 * the LAN card copy") claim it here so the root, absolutely-positioned
 * instance stands down while they are mounted.
 */
let inlineClaims = 0;
const claimListeners = new Set<() => void>();
function claimInlinePrompt(): () => void {
  inlineClaims++;
  for (const l of claimListeners) l();
  return () => {
    inlineClaims--;
    for (const l of claimListeners) l();
  };
}
function subscribeClaims(fn: () => void): () => void {
  claimListeners.add(fn);
  return () => {
    claimListeners.delete(fn);
  };
}
const readClaims = () => inlineClaims > 0;
const readNoClaims = () => false;

/**
 * Browsers reject `Element.requestFullscreen()` outside a user-activation
 * gesture (a tap, click, key press). An `orientationchange` /  `resize`
 * event from rotating the device is *not* counted, so we can't silently
 * enter fullscreen when the user flips to landscape. Instead, mount a
 * small "tap for fullscreen" button in the corner whenever:
 *
 *   - the platform is web (no DOM on native targets),
 *   - the browser can put a page in fullscreen (Safari on iPhone can't),
 *   - the viewport is in landscape orientation (via `useIsLandscape`,
 *     the shared matchMedia-based hook — see CLAUDE.md's "Orientation"
 *     convention),
 *   - the height is small enough to be a phone (`< 600 px`), so iPad
 *     landscape and laptops don't trigger the prompt,
 *   - we're not already in fullscreen,
 *   - the user hasn't dismissed this session,
 *   - no tutorial lesson (or its completion prompt) is showing — the
 *     prompt mounts above the coach-mark overlay and would sit on the
 *     caption card's corner in the landscape side dock.
 *
 * Tapping the button is a user gesture, so `requestFullscreen()` from
 * the press handler succeeds. Rotating back to portrait resets the
 * dismissal so a later landscape rotation gets another offer.
 *
 * Orientation specifically reads `matchMedia('(orientation: landscape)')`
 * rather than a raw `width > height` compare — Android Chrome shrinks
 * `window.innerHeight` when the soft keyboard opens, which can flip a
 * dimension-based check mid-tap and unmount the prompt out from under
 * the user. The matchMedia query stays pinned to the device's physical
 * orientation regardless of the keyboard.
 *
 * No-op on native (React Native Web's `document` shim doesn't exist on
 * iOS / Android, and the OS already handles fullscreen via its own
 * shell). SSR-safe — every DOM access is gated on `typeof document`.
 */
export function FullscreenPrompt({ inline = false }: { inline?: boolean } = {}) {
  const { m } = useI18n();
  const { height } = useWindowDimensions();
  const isLandscape = useIsLandscape();
  const [inFullscreen, setInFullscreen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const tutorialShowing = useTutorial((s) => s.active !== null || s.justCompleted !== null);
  const glass = useRenderer() === '3d' || inline;
  const claimed = useSyncExternalStore(subscribeClaims, readClaims, readNoClaims);
  // An inline host owns the prompt while mounted (see `claimInlinePrompt`).
  useEffect(() => (inline ? claimInlinePrompt() : undefined), [inline]);

  // Subscribe to the browser's fullscreen-change event so the prompt
  // re-mounts when the user exits fullscreen via Esc / system chrome.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (typeof document === 'undefined') return;
    const update = () => setInFullscreen(isWebFullscreen());
    update();
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update);
    };
  }, []);

  // Reset the manual dismissal when the user rotates back to portrait
  // — a fresh landscape flip should offer the prompt again.
  useEffect(() => {
    if (!isLandscape) setDismissed(false);
  }, [isLandscape]);

  if (Platform.OS !== 'web') return null;
  if (typeof document === 'undefined') return null;
  if (!fullscreenRequest()) return null;
  if (!isLandscape) return null;
  if (height >= 600) return null;
  if (inFullscreen) return null;
  if (dismissed) return null;
  if (tutorialShowing) return null;
  if (!inline && claimed) return null;

  return (
    // Top-right corner. The post-V2_3 landscape layout puts the ☰
    // menu pill at top-LEFT in the chrome row, so placing the
    // fullscreen prompt there now intercepts the menu tap. The right
    // edge of the chrome row hosts the rightmost `DenseOppRow` strip
    // — non-interactive (no Pressable wrap), and the prompt
    // self-hides as soon as the user accepts / dismisses, so the
    // brief visual overlap with the opponent's name + countdown is
    // acceptable. `pointerEvents="box-none"` so the wrapper itself
    // doesn't catch taps — only its Pressable children do.
    <View
      pointerEvents="box-none"
      style={
        inline
          ? // In a header row: the two pills side by side, scrolling with
            // the page, so no card ever passes under them.
            { flexDirection: 'row', alignItems: 'center', gap: 4 }
          : { position: 'absolute', top: 8, right: 8, zIndex: 1000, alignItems: 'flex-end' }
      }
    >
      <Pressable
        onPress={requestWebFullscreen}
        accessibilityRole="button"
        accessibilityLabel={m.enterFullscreen}
        style={({ pressed }) =>
          glass
            ? {
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: inline ? 12 : 999,
                ...(inline ? { minHeight: 44, paddingHorizontal: 9 } : {}),
                backgroundColor: pressed ? GLASS_PROMPT.bgPressed : GLASS_PROMPT.bg,
                borderWidth: 1,
                borderColor: GLASS_PROMPT.border,
                boxShadow: '0px 12px 40px rgba(0,0,0,0.35)',
              }
            : {
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 8,
                backgroundColor: pressed ? '#c89432' : 'rgba(216,168,90,0.95)',
                borderWidth: 1,
                borderColor: '#a87f24',
                boxShadow: '0px 2px 6px rgba(0,0,0,0.25)',
              }
        }
      >
        <FullscreenIcon size={inline ? 16 : 14} color={glass ? GLASS_PROMPT.gold : '#3a2c0d'} />
        <Text
          style={{
            fontSize: glass ? 10 : 9,
            lineHeight: 14,
            fontWeight: glass ? '800' : '900',
            color: glass ? GLASS_PROMPT.fg : '#3a2c0d',
            letterSpacing: glass ? 1.6 : 0.5,
          }}
        >
          {m.fullscreen}
        </Text>
      </Pressable>
      <TouchTarget
        // Stacked, it borrows the edge of the taller button above: the match has
        // controls of its own right below.
        slop={
          inline
            ? { top: 8, bottom: 8, left: 6, right: 3 }
            : { top: glass ? 8 : 10, bottom: glass ? 2 : 5, left: 8 }
        }
        onPress={() => setDismissed(true)}
        accessibilityRole="button"
        accessibilityLabel={m.dismissFullscreen}
        style={({ pressed }) => ({
          marginTop: inline ? 0 : glass ? 4 : 2,
          alignSelf: inline ? 'center' : 'flex-end',
          paddingHorizontal: glass ? 9 : 6,
          paddingVertical: glass ? 3 : 2,
          opacity: pressed ? 0.55 : 1,
          backgroundColor: glass ? GLASS_PROMPT.dismissBg : 'rgba(0,0,0,0.62)',
          borderWidth: glass ? 1 : 0,
          borderColor: glass ? 'rgba(255,255,255,0.12)' : 'transparent',
          borderRadius: glass ? 999 : 5,
          ...(inline
            ? {
                width: 44,
                height: 44,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 12,
              }
            : {}),
        })}
      >
        <Text
          style={{
            fontSize: inline ? 16 : glass ? 10 : 8,
            lineHeight: inline ? 20 : 14,
            fontWeight: '800',
            color: glass ? GLASS_PROMPT.dismissFg : COLORS.paper,
            letterSpacing: glass ? 1.2 : 0.5,
            textTransform: 'uppercase',
          }}
        >
          {inline ? '×' : m.dismiss}
        </Text>
      </TouchTarget>
    </View>
  );
}

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void>;
}
interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void>;
}

function isWebFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const d = document as FullscreenDocument;
  return Boolean(d.fullscreenElement ?? d.webkitFullscreenElement);
}

function fullscreenRequest(): (() => Promise<void>) | undefined {
  const el = document.documentElement as FullscreenElement;
  return (el.requestFullscreen ?? el.webkitRequestFullscreen)?.bind(el);
}

function requestWebFullscreen() {
  fullscreenRequest()?.().catch((e) => {
    // Most failures are the user denying the permission prompt — log
    // and move on. The button stays mounted so they can retry.
    console.warn('fullscreen request failed', e);
  });
}
