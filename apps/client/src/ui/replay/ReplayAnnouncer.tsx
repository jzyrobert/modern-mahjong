import { useI18n } from '../../i18n';
import { usePlayback } from '../../replay/playback';
import { LiveRegion } from '../match/TableAnnouncer';
import { describeEvent, playerName } from './events';

/**
 * Says what happened on the frame the player stops on. During playback it is
 * silent: frames pass faster than a screen reader can read them.
 */
export function ReplayAnnouncer() {
  const i18n = useI18n();
  const { events, header, cursor, isPlaying } = usePlayback();
  const nameFor = (seat: Parameters<typeof playerName>[1]) => playerName(header, seat);
  const text = isPlaying ? '' : events.map((e) => describeEvent(e, nameFor, i18n)).join(' · ');
  return <LiveRegion testID="replay-news" live="polite" message={{ text, seq: cursor }} />;
}
