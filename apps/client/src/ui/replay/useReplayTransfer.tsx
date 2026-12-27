import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { copyText } from '../../copyText';
import { useI18n } from '../../i18n';
import { errorText } from '../../i18n/errors';
import { resolveServerHost } from '../../net/server-host';
import { uploadCloudReplay } from '../../replay/cloud';
import {
  canDownloadReplay,
  downloadLocalReplayJson,
  downloadSharedReplayJson,
} from '../../replay/exportFile';
import { exportRecordToClipboard } from '../../replay/exportImport';
import type { ReplayRecord } from '../../replay/types';
import { ManualCopyDialog } from '../ManualCopyDialog';
import { sheetPalette } from '../match/sheetTheme';
import { MENU, TYPE } from '../menu/theme';
import { formatBytes } from './libraryHelpers';

type Feedback =
  | { kind: 'pending'; text: string }
  | { kind: 'notice'; text: string; tone: 'error' | 'success' }
  | { kind: 'manual'; format: 'link' | 'json'; text: string };

/** Links and JSON stay selectable until dismissed. Only transient messages
 * expire, and an earlier clipboard request cannot overwrite the latest one. */
export function useReplayTransfer(glass: boolean, location: 'player' | 'library' = 'player') {
  const insets = useSafeAreaInsets();
  const { t, r, locale } = useI18n();
  const sequence = useRef(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  useEffect(() => {
    if (feedback?.kind !== 'notice') return;
    const timeout = setTimeout(() => setFeedback(null), feedback.tone === 'error' ? 5000 : 3000);
    return () => clearTimeout(timeout);
  }, [feedback]);

  const notify = useCallback((text: string, tone: 'error' | 'success' = 'success') => {
    sequence.current++;
    setFeedback({ kind: 'notice', text, tone });
  }, []);

  const downloadError = location === 'library' ? r.libraryDownloadFailed : r.downloadFailed;
  const downloadLocal = useCallback(
    (record: ReplayRecord) => {
      try {
        if (downloadLocalReplayJson(record).ok) return notify(t.replaysDownloadedToast);
      } catch {
        // Blob support does not guarantee that the browser allows file downloads.
      }
      notify(downloadError, 'error');
    },
    [downloadError, t.replaysDownloadedToast, notify],
  );

  const downloadShared = async (id: string) => {
    const request = ++sequence.current;
    setFeedback({ kind: 'pending', text: r.downloading });
    const started = await downloadSharedReplayJson(resolveServerHost(), id);
    if (request !== sequence.current) return;
    if (started) notify(t.replaysDownloadedToast);
    else notify(downloadError, 'error');
  };

  const copyJson = async (record: ReplayRecord) => {
    const request = ++sequence.current;
    setFeedback(null);
    try {
      const result = await exportRecordToClipboard(record);
      if (request !== sequence.current) return;
      if (result.copied) notify(r.copiedSize(formatBytes(result.bytes)));
      else setFeedback({ kind: 'manual', format: 'json', text: result.json });
    } catch {
      if (request === sequence.current) notify(r.copyFailed, 'error');
    }
  };

  const share = async (record: ReplayRecord, onToken?: () => void) => {
    const request = ++sequence.current;
    setFeedback({ kind: 'pending', text: r.uploading });
    let result: Awaited<ReturnType<typeof uploadCloudReplay>>;
    try {
      result = await uploadCloudReplay(record, { host: resolveServerHost() });
    } catch {
      if (request === sequence.current) notify(r.shareFailed, 'error');
      return;
    }
    if (result.ok && result.deleteToken) onToken?.();
    if (request !== sequence.current) return;
    if (!result.ok) {
      notify(errorText(result.error, locale), 'error');
      return;
    }
    const copied = await copyText(result.shareUrl);
    if (request !== sequence.current) return;
    if (copied) notify(r.shareLinkCopied);
    else setFeedback({ kind: 'manual', format: 'link', text: result.shareUrl });
  };

  const message = feedback && feedback.kind !== 'manual' ? feedback.text : null;
  const isError = feedback?.kind === 'notice' && feedback.tone === 'error';
  const palette = sheetPalette(glass ? 'glass' : 'paper');
  // The live region stays mounted. Long notices wrap over the table without
  // displacing the file controls or changing the scrubber's position.
  const feedbackLayer = (
    <>
      <View
        accessibilityLiveRegion="polite"
        testID="replay-notice"
        pointerEvents="none"
        style={{
          position: 'absolute',
          zIndex: 30, // Above both players’ danger maps.
          ...(location === 'library' ? { bottom: insets.bottom + 20 } : { top: insets.top + 64 }),
          left: insets.left + 16,
          right: insets.right + 16,
          alignItems: 'center',
        }}
      >
        {message ? (
          <View
            style={{
              maxWidth: '100%',
              borderRadius: 12,
              backgroundColor: glass ? MENU.void0 : palette.surface,
              borderWidth: 1,
              borderColor: isError ? palette.redBorder : palette.goldBorder,
              paddingHorizontal: 14,
              paddingVertical: 9,
            }}
          >
            <Text
              style={[
                TYPE.small,
                {
                  textAlign: 'center',
                  maxWidth: 460,
                  color: isError ? palette.red : glass ? MENU.goldHi : palette.text,
                },
              ]}
            >
              {message}
            </Text>
          </View>
        ) : null}
      </View>
      {feedback?.kind === 'manual' ? (
        <ManualCopyDialog
          testID={`replay-${feedback.format}-manual`}
          glass={glass}
          value={feedback.text}
          onClose={() => setFeedback(null)}
        />
      ) : null}
    </>
  );
  return {
    copyJson,
    share,
    notify,
    feedbackLayer,
    downloadLocal: canDownloadReplay() ? downloadLocal : undefined,
    downloadShared: canDownloadReplay() ? downloadShared : undefined,
  };
}
