import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireOptionalNativeModule = vi.hoisted(() => vi.fn<() => unknown>(() => null));

vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule,
}));

async function loadLanServer() {
  vi.resetModules();
  return import('./LanServer');
}

beforeEach(() => {
  requireOptionalNativeModule.mockReset();
});

describe('isLanServerAvailable', () => {
  it('returns false when the native module is absent (web / Expo Go)', async () => {
    requireOptionalNativeModule.mockReturnValue(null);
    const mod = await loadLanServer();
    expect(mod.isLanServerAvailable()).toBe(false);
  });

  it('returns false when the native module omits isSupported', async () => {
    requireOptionalNativeModule.mockReturnValue({});
    const mod = await loadLanServer();
    expect(mod.isLanServerAvailable()).toBe(false);
  });

  it('returns false when the native module reports isSupported: false (iOS skeleton)', async () => {
    requireOptionalNativeModule.mockReturnValue({ isSupported: false });
    const mod = await loadLanServer();
    expect(mod.isLanServerAvailable()).toBe(false);
  });

  it('returns true when the native module reports isSupported: true (Android)', async () => {
    requireOptionalNativeModule.mockReturnValue({ isSupported: true });
    const mod = await loadLanServer();
    expect(mod.isLanServerAvailable()).toBe(true);
  });
});
