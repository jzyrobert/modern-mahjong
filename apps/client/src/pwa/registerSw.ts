import { Platform } from 'react-native';
import { afterPaintWhenIdle } from '../ui/afterPaint';

/**
 * Register the offline service worker (`public/sw.js`) in production web
 * deployments. Skips dev servers and localhost/127.0.0.1 so local HMR and
 * Playwright E2E runs never serve stale cached responses across contexts.
 * Installing downloads the whole app, the 3D scenes included, so it waits
 * until the page has painted and gone idle.
 */
export function registerServiceWorker(): void {
  if (Platform.OS !== 'web') return;
  if (typeof __DEV__ !== 'undefined' && __DEV__) return;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;

  const { hostname, protocol } = window.location;
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') return;
  if (protocol !== 'https:' && protocol !== 'http:') return;

  const register = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch(() => {
        // Offline / unsupported context (e.g. non-secure LAN HTTP) — silent no-op.
      });
  };

  afterPaintWhenIdle(register);
}
