import { useI18n } from '../../i18n';
import { useRecorder } from '../../replay/recorder';
import { useGame } from '../../state/game';

/** A manual save also saves future hands. Stopping leaves the library copy intact. */
export function useReplaySave() {
  const { m } = useI18n();
  const active = useRecorder((s) => s.draft !== null);
  const saving = useRecorder((s) => s.savedThisMatch);
  const save = useRecorder((s) => s.saveExplicit);
  const stop = useRecorder((s) => s.discardThisMatch);
  const autoRecord = useGame((s) => s.settings.autoRecordReplays);
  const quota = useGame((s) => s.settings.replayQuota);
  const failed = useRecorder((s) => s.saveFailed);
  const hasCopy = useRecorder((s) => (s.draft?.savedFrames ?? 0) > 0);
  if (!active || (autoRecord && !failed)) return null;
  // Both the menu and result card reflect the same recording, even if
  // one of them unmounts or the player changes the automatic setting.
  const feedback = failed
    ? saving || autoRecord
      ? m.replayUpdateFailed
      : m.saveFailedHint
    : saving
      ? m.savedMatchHint
      : hasCopy
        ? m.savingStopped
        : null;
  return {
    saving,
    failed,
    autoRecord,
    feedback,
    label: saving ? m.stopSaving : m.saveReplay,
    toggle() {
      if (saving) stop();
      else save(quota);
    },
  };
}
