// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearInviteQueryParams } from './useConfirmLeaveMatch';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ dismissTo: vi.fn() }),
}));
vi.mock('@/src/net/transport-context', () => ({
  useTransport: () => ({}),
}));

describe('clearInviteQueryParams (hash-relocated Expo Router URLs)', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('strips hash-relocated ?join= while preserving #fragment and safe params', () => {
    window.history.replaceState(null, '', '/#top?join=ABCDE&renderer=classic');
    clearInviteQueryParams();
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#top?renderer=classic');
  });

  it('strips hash-relocated ?spectate= and keeps bare #fragment', () => {
    window.history.replaceState(null, '', '/#section?spectate=WXYZ9');
    clearInviteQueryParams();
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#section');
  });

  it('clears empty hash when #?join= had no fragment name', () => {
    window.history.replaceState(null, '', '/#?join=ABCDE');
    clearInviteQueryParams();
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
  });

  it('preserves search ?serverUrl= when cleaning hash-relocated invite params', () => {
    window.history.replaceState(
      null,
      '',
      '/?serverUrl=http%3A%2F%2F127.0.0.1%3A8787#top?join=ABCDE',
    );
    clearInviteQueryParams();
    expect(window.location.search).toBe('?serverUrl=http%3A%2F%2F127.0.0.1%3A8787');
    expect(window.location.hash).toBe('#top');
  });
});
