import { LanHostBridge, type LanHostBridgeNative } from '@mahjong/match-session';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  addListener as lanAddListener,
  close as lanClose,
  send as lanSend,
  stop as lanStop,
  unadvertise as lanUnadvertise,
} from '../native/lan-server';

/**
 * Client-side wiring for the host-side `LanHostBridge` (which lives
 * in `@mahjong/match-session` so vitest can cover it without dragging
 * the test runner into the Expo app). This file does two small things:
 *
 *   1. Adapts the real `expo-lan-server` module to the bridge's
 *      `LanHostBridgeNative` interface — the only complication is
 *      `addListener`, whose overloaded signature lets the bridge ask
 *      for narrower-typed subscriptions.
 *   2. Hands out a single process-global bridge instance and ends it
 *      together with the embedded NanoHTTPD server (which is itself
 *      process-global — only one can bind a port at a time, so there's
 *      no value in supporting multiple bridges).
 *
 * The match runs on JS timers in this process, and React Native pauses
 * those with the activity. A host whose screen times out would freeze the
 * table for every guest, so the screen stays on for as long as we host.
 */

const KEEP_AWAKE_TAG = 'lan-host';

const nativeAdapter: LanHostBridgeNative = {
  // The bridge's interface narrows `addListener` per-event. Forwarding
  // it through this object preserves the overload resolution at each
  // call site inside the bridge.
  addListener: ((event: string, cb: (e: unknown) => void) =>
    // biome-ignore lint/suspicious/noExplicitAny: shimming overloaded export
    lanAddListener(event as any, cb as any)) as LanHostBridgeNative['addListener'],
  send: lanSend,
  close: lanClose,
};

let active: LanHostBridge | null = null;

let stopping: Promise<void> = Promise.resolve();

export function startLanHostBridge(): LanHostBridge {
  active?.dispose();
  active = new LanHostBridge({ native: nativeAdapter });
  activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch((err) =>
    console.warn('startLanHostBridge: keep-awake failed', err),
  );
  return active;
}

/**
 * Tell the guests, then stop the mDNS advertisement and the server. Safe to
 * call when nothing is running. Await it before `start()`: a stop that is
 * still under way would otherwise take the new server down with it.
 */
export function stopLanHosting(): Promise<void> {
  const bridge = active;
  active = null;
  stopping = stopping.then(async () => {
    if (bridge) {
      await bridge.shutdown().catch((err) => console.warn('stopLanHosting: shutdown failed', err));
      await deactivateKeepAwake(KEEP_AWAKE_TAG).catch((err) =>
        console.warn('stopLanHosting: keep-awake failed', err),
      );
    }
    await lanUnadvertise().catch((err) => console.warn('stopLanHosting: unadvertise failed', err));
    await lanStop().catch((err) => console.warn('stopLanHosting: stop failed', err));
  });
  return stopping;
}

export function getActiveLanHostBridge(): LanHostBridge | null {
  return active;
}
