import '@/src/polyfills';

import { type ErrorBoundaryProps, Stack, usePathname } from 'expo-router';
import Head from 'expo-router/head';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useI18n } from '@/src/i18n';
import { shouldHideFullscreenPrompt } from '@/src/net/match-route';
import { TransportProvider } from '@/src/net/transport-context';
import { registerServiceWorker } from '@/src/pwa/registerSw';
import { DiceCeremony } from '@/src/ui/DiceCeremony';
import { ErrorRecoveryView } from '@/src/ui/ErrorBoundary';
import { FlipBagProvider } from '@/src/ui/FlipBag';
import { FullscreenPrompt } from '@/src/ui/FullscreenPrompt';
import { MENU } from '@/src/ui/menu/theme';
import { pageTitle } from '@/src/ui/pageTitle';
import { ShuffleOverlay } from '@/src/ui/ShuffleOverlay';
import { useSpaceActivation } from '@/src/ui/spaceActivation';
import { TargetRegistryProvider } from '@/src/ui/tutorial/TargetRegistry';
import { TutorialOverlay } from '@/src/ui/tutorial/TutorialOverlay';
import { useIsHydrated } from '@/src/ui/useIsHydrated';
import { WinCelebration } from '@/src/ui/WinCelebration';

/**
 * Root layout. Mounts the providers every screen needs:
 * - `@/src/polyfills` (platform-split): on native, pulls in
 *   `expo-sqlite/localStorage/install` so the existing localStorage
 *   calls in `identity.ts` and `state/game.ts` survive WebView wipes /
 *   reinstalls. On web, no-ops.
 * - `SafeAreaProvider`: shared safe-area insets for all screens.
 * - A light status bar over the same dark ground on every page.
 * - Match-flow overlays (DiceCeremony, ShuffleOverlay, WinCelebration) —
 *   absolute-positioned, gated on engine state slices, animated with
 *   RN core `Animated` so they work in Expo Go without reanimated.
 *   Mounted at root so they layer over both `/` (lobby) and `/match`.
 * - `FlipBagProvider` — the shared rect cache used by `<FlipView>`-
 *   wrapped tiles for layoutId-style FLIP transitions (wall→hand on
 *   draw, hand→discard, discard→meld, between-hand dispense). Lives at
 *   root so a tile's identity survives across route changes (e.g. lobby
 *   → match).
 *
 * The route tree itself is mounted through `<RouteTree>`, which keeps
 * it out of the static render — see the note there.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return <ErrorRecoveryView error={error} onRetry={retry} />;
}

export default function RootLayout() {
  useSpaceActivation();
  useEffect(() => {
    registerServiceWorker();
  }, []);
  return (
    <View style={{ flex: 1 }}>
      {Platform.OS === 'web' ? <DocumentHead /> : null}
      <SafeAreaProvider>
        <TransportProvider>
          <FlipBagProvider>
            <TargetRegistryProvider>
              <StatusBar style="light" backgroundColor={MENU.void0} />
              <RouteTree />
            </TargetRegistryProvider>
          </FlipBagProvider>
        </TransportProvider>
      </SafeAreaProvider>
    </View>
  );
}

/**
 * Page title and language. Rendered outside `<RouteTree>`, so the static
 * HTML of every route carries its title (in English, like the document it
 * sits in), and both follow the language setting once the app runs.
 */
function DocumentHead() {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return (
    <Head>
      <title>{pageTitle(pathname, t)}</title>
    </Head>
  );
}

/**
 * The `<Stack>` of routes plus the root-level match overlays, rendered
 * only once the client has hydrated.
 *
 * `expo export` (`web.output: "static"`) pre-renders every route in
 * Node, and React then hydrates that HTML in the browser. Every screen
 * here branches at render time on things Node can't know and that
 * differ per client: viewport size (`useWindowDimensions` is 0×0 in
 * Node, so the pre-render always took the phone layout), the
 * `localStorage`-backed display name / settings / replay library,
 * `matchMedia` orientation, WebGL2 availability. Whatever the static
 * render picks is wrong for some — on a desktop, for every — client,
 * and React 19 treats any such difference as a hydration failure
 * (error #418: it throws the pre-rendered tree away and re-renders on
 * the client). Before the `localStorage` guard in `src/identity.ts`
 * the pre-render threw outright and left the screen's Suspense
 * boundary marked client-rendered (`<!--$!-->`, error #419 on every
 * page load).
 *
 * The static HTML, hydration shell, page and router all share one
 * background. Changing the table view never repaints the browser chrome.
 * Native and non-SSR client renders skip the shell entirely because
 * `useIsHydrated` is `true` on their first render.
 */
function RouteTree() {
  const hydrated = useIsHydrated();
  const pathname = usePathname();
  if (!hydrated) return <View style={{ flex: 1, backgroundColor: MENU.void0 }} />;
  const hideFullscreenPrompt = shouldHideFullscreenPrompt(pathname);
  return (
    <>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: MENU.void0 },
        }}
      />
      <ShuffleOverlay />
      <DiceCeremony />
      <WinCelebration />
      <TutorialOverlay />
      {hideFullscreenPrompt ? null : <FullscreenPrompt />}
    </>
  );
}
