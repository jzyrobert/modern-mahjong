import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../i18n';
import { useTutorial } from '../state/tutorial';
import { FullscreenIcon } from './menu/icons';
import { MENU } from './menu/palette';
import { TouchTarget } from './TouchTarget';
import { useIsLandscape } from './useOrientation';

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
// Changing from the lobby header to the table must keep a prior dismissal.
let dismissedForLandscape = false;
const readDismissed = () => dismissedForLandscape;
function setDismissed(value: boolean) {
  if (dismissedForLandscape === value) return;
  dismissedForLandscape = value;
  for (const notify of claimListeners) notify();
}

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
export function FullscreenPrompt({ inline = false }: { inline?: boolean | 'table' } = {}) {
  const { m } = useI18n();
  const { height } = useWindowDimensions();
  const isLandscape = useIsLandscape();
  const [inFullscreen, setInFullscreen] = useState(false);
  const dismissed = useSyncExternalStore(subscribeClaims, readDismissed, readNoClaims);
  const tutorialShowing = useTutorial((s) => s.active !== null || s.justCompleted !== null);
  const compact = inline === 'table';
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
    <View
      pointerEvents="box-none"
      testID="fullscreen-prompt"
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
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingHorizontal: compact ? 0 : inline ? 9 : 12,
          paddingVertical: compact ? 0 : 7,
          borderRadius: inline ? 12 : 999,
          ...(inline ? { minHeight: 44 } : {}),
          ...(compact ? { width: 44 } : {}),
          backgroundColor: pressed ? MENU.jade : MENU.glassBg,
          borderWidth: 1,
          borderColor: MENU.goldEdge,
          boxShadow: MENU.shadowSoft,
        })}
      >
        <FullscreenIcon size={compact ? 21 : inline ? 16 : 14} color={MENU.goldHi} />
        {!compact && (
          <Text
            style={{
              fontSize: 10,
              lineHeight: 14,
              fontWeight: '800',
              color: MENU.text,
              letterSpacing: 1.6,
            }}
          >
            {m.fullscreen}
          </Text>
        )}
      </Pressable>
      <TouchTarget
        // Stacked, it borrows the edge of the taller button above: the match has
        // controls of its own right below.
        slop={inline ? {} : { top: 8, bottom: 2, left: 8 }}
        onPress={() => setDismissed(true)}
        accessibilityRole="button"
        accessibilityLabel={m.dismissFullscreen}
        style={({ pressed }) => ({
          marginTop: inline ? 0 : 4,
          alignSelf: inline ? 'center' : 'flex-end',
          paddingHorizontal: 9,
          paddingVertical: 3,
          opacity: pressed ? 0.55 : 1,
          backgroundColor: MENU.glassSolid,
          borderWidth: 1,
          borderColor: MENU.hairline,
          borderRadius: 999,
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
            fontSize: inline ? 16 : 10,
            lineHeight: inline ? 20 : 14,
            fontWeight: '800',
            color: MENU.text2,
            letterSpacing: 1.2,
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
