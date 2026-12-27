import { stripInviteFromUrl } from '@/src/net/invite-url';
import { matchUrlFor } from '@/src/net/join-info';
import { useTransport } from '@/src/net/transport-context';
import { generateMatchCode } from '@mahjong/protocol';
import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { isActiveMatchState, useGame } from '../../state/game';
import { hasActiveMatchToConfirm } from './activeMatch';

export type LobbyLeaveAction =
  | { kind: 'solo' }
  | { kind: 'join'; code: string; asSpectator?: boolean | undefined }
  | { kind: 'create' }
  | { kind: 'quickMatch' }
  | { kind: 'lan'; hostUrl: string; code: string }
  | { kind: 'hostLan' }
  | { kind: 'tutorial'; lessonId: string };

/**
 * Strip `?join=` and `?spectate=` from the web URL (including params relocated
 * after `#fragment?…` by Expo Router web) without reloading or disturbing
 * unrelated params (e.g. `?serverUrl=`, `?renderer=`) or the `#fragment`.
 */
export function clearInviteQueryParams(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.history?.replaceState) {
    return;
  }
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const nextUrl = stripInviteFromUrl(currentUrl);
  if (nextUrl === currentUrl) return;
  window.history.replaceState(window.history.state, '', nextUrl);
}

interface UseConfirmLeaveMatchOptions {
  setCode: (code: string) => void;
  onStartQuickMatch: () => void;
  onStartHostLan: () => void;
}

/**
 * Shared guard for every lobby entry point that would abandon a live match
 * or overwrite a saved unfinished solo match. Keeps `Lobby` and `MobileLobby`
 * on one code path and clears stale `?join=` / `?spectate=` params on Stay so
 * clicking "Resume match" immediately navigates back into the saved match.
 */
export function useConfirmLeaveMatch({
  setCode,
  onStartQuickMatch,
  onStartHostLan,
}: UseConfirmLeaveMatchOptions) {
  const router = useRouter();
  const transport = useTransport();
  const [pendingLeaveAction, setPendingLeaveAction] = useState<LobbyLeaveAction | null>(null);

  const setCodeRef = useRef(setCode);
  setCodeRef.current = setCode;
  const quickMatchRef = useRef(onStartQuickMatch);
  quickMatchRef.current = onStartQuickMatch;
  const hostLanRef = useRef(onStartHostLan);
  hostLanRef.current = onStartHostLan;

  const executeAction = useCallback(
    (action: LobbyLeaveAction) => {
      switch (action.kind) {
        case 'solo':
          transport.joinSolo();
          return;
        case 'join':
          transport.joinOnline(action.code, action.asSpectator ? { asSpectator: true } : undefined);
          return;
        case 'create': {
          const fresh = generateMatchCode();
          setCodeRef.current(fresh);
          transport.joinOnline(fresh);
          return;
        }
        case 'quickMatch':
          quickMatchRef.current();
          return;
        case 'lan':
          transport.joinLan(action.hostUrl, action.code);
          return;
        case 'hostLan':
          hostLanRef.current();
          return;
        case 'tutorial':
          transport.joinSoloTutorial(action.lessonId);
          return;
      }
    },
    [transport],
  );

  const runOrConfirmLeave = useCallback(
    (action: LobbyLeaveAction) => {
      if (hasActiveMatchToConfirm({ includeSavedSolo: true })) {
        setPendingLeaveAction(action);
        return;
      }
      executeAction(action);
    },
    [executeAction],
  );

  const promptLeaveForInvite = useCallback((action: { code: string; asSpectator?: boolean }) => {
    setPendingLeaveAction({
      kind: 'join',
      code: action.code,
      ...(action.asSpectator ? { asSpectator: true } : {}),
    });
  }, []);

  const stayInCurrentMatch = useCallback(() => {
    setPendingLeaveAction(null);
    clearInviteQueryParams();
    if (isActiveMatchState(useGame.getState().state)) {
      router.dismissTo(matchUrlFor(transport.joinInfo));
    }
  }, [router, transport.joinInfo]);

  const confirmLeaveAndProceed = useCallback(() => {
    const action = pendingLeaveAction;
    setPendingLeaveAction(null);
    if (!action) return;
    if (action.kind !== 'join') clearInviteQueryParams();
    // `joinSoloTutorial` handles leaving an active in-memory match itself so
    // the table transitions directly into the lesson without unmounting.
    if (action.kind !== 'tutorial' && isActiveMatchState(useGame.getState().state)) {
      transport.leave();
    }
    executeAction(action);
  }, [executeAction, pendingLeaveAction, transport]);

  return {
    confirmLeaveOpen: pendingLeaveAction !== null,
    runOrConfirmLeave,
    promptLeaveForInvite,
    stayInCurrentMatch,
    confirmLeaveAndProceed,
  };
}
