import { Platform } from 'react-native';
import { useI18n } from '../i18n';
import { describeRefusal } from '../net/refusal';
import { useTransport } from '../net/transport-context';

export interface Refusal {
  message: string;
  /** The button that can get the player in, if there is one. */
  action: { label: string; onPress: () => void } | null;
}

/** Why the server turned this player away, in their language. Null when it hasn't. */
export function useRefusal(): Refusal | null {
  const { t } = useI18n();
  const { refusal, reconnectNow } = useTransport();
  if (refusal === null) return null;
  const { message, retry } = describeRefusal(refusal, t);
  const reload = refusal === 'VERSION';
  // Only a browser can fetch a newer app by reloading.
  if (retry === null || (reload && Platform.OS !== 'web')) return { message, action: null };
  return {
    message,
    action: { label: retry, onPress: reload ? () => window.location.reload() : reconnectNow },
  };
}
