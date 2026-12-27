import * as Clipboard from 'expo-clipboard';
import { Platform } from 'react-native';

/** Expo's legacy browser fallback can report success when the browser
 * refused to copy. Keep the text available for manual copying in that case. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (Platform.OS !== 'web') return await Clipboard.setStringAsync(text);
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
