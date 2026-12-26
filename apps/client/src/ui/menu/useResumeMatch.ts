import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTransport } from '../../net/transport-context';
import {
  type SoloSnapshot,
  readUnfinishedSolo,
  subscribeSoloSnapshot,
} from '../../state/solo-persist';

/**
 * Goes back into the solo match that was open when the app was closed, or null
 * without one. It is null on the first render too: the page is rendered ahead of
 * time, where there is no storage to read.
 */
export function useResumeMatch(): (() => void) | null {
  const { joinSoloResume } = useTransport();
  const [saved, setSaved] = useState<SoloSnapshot | null>(null);
  useFocusEffect(
    useCallback(() => {
      setSaved(readUnfinishedSolo());
      return subscribeSoloSnapshot(() => {
        setSaved(readUnfinishedSolo());
      });
    }, []),
  );
  return saved && (() => joinSoloResume(saved));
}
