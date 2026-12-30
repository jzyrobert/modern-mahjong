import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useI18n } from '../../i18n';
import { ThumbSidePicker } from './ThumbSidePicker';
import { glass, MENU } from './theme';
import { useMenuOccluder } from './useMenuOccluder';

interface OneHandedDockProps {
  side: 'left' | 'right';
  /** Why a join failed, with its retry button. */
  status: ReactNode;
  resume: ReactNode;
  play: ReactNode;
  /** Quick Match, or the pending join that takes its place. */
  online: ReactNode;
  settings: ReactNode;
}

/**
 * The home screen's main buttons within reach of one thumb, below the page so
 * they cover none of it. The buttons used most are lowest and stay where they
 * are when a message appears. Even with a match to resume and a failed join,
 * the retry button stays within 230 px of the bottom.
 */
export function OneHandedDock({
  side,
  status,
  resume,
  play,
  online,
  settings,
}: OneHandedDockProps) {
  const { t } = useI18n();
  const occluder = useMenuOccluder('glass');
  return (
    <View
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      role="region"
      accessibilityLabel={t.oneHandedPlay}
      testID="one-handed-dock"
      style={{
        flexShrink: 0,
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 8,
        ...glass({ quiet: true, radius: 0, flat: true }),
        backgroundColor: MENU.glassSolid,
        borderWidth: 0,
        borderTopWidth: 1,
        borderTopColor: MENU.hairlineSoft,
      }}
    >
      <ThumbSidePicker />
      {status}
      {resume}
      {play}
      <View
        style={{
          flexDirection: side === 'left' ? 'row-reverse' : 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>{online}</View>
        {settings}
      </View>
    </View>
  );
}
