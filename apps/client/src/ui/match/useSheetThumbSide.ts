import { useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import { useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
import { isPortraitPhone } from '../menu/heroAnchor';

/**
 * The side whose thumb the menu and Settings are laid out for on an upright
 * phone, or null for the usual sheet.
 *
 * Settings can change this while it is open. Close then moves to the other
 * thumb, but the title bar stays at the end of the sheet it opened with, so the
 * page does not jump under the finger. Turning the mode on or off counts from
 * the next time a sheet opens. A lesson keeps the usual sheet, as it does the
 * usual table controls.
 */
export function useSheetThumbSide(open: boolean): 'left' | 'right' | null {
  const setting = useGame((s) => s.settings.thumbSide);
  const inLesson = useTutorial((s) => s.active !== null);
  const { width, height } = useWindowDimensions();
  const wasOpen = useRef(false);
  const side = useRef<'left' | 'right' | null>(null);
  if (open) {
    const chosen = setting === 'off' ? null : setting;
    if (!wasOpen.current) side.current = inLesson ? null : chosen;
    else if (side.current && chosen) side.current = chosen;
  }
  wasOpen.current = open;
  return isPortraitPhone(width, height) ? side.current : null;
}
