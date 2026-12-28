import { type ReactNode, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlaybackProvider } from '../../replay/playback';
import type { ReplayRecord } from '../../replay/types';
import { ReplayTable3D } from '../../three/entry';
import { Main } from '../Main';
import { LobbyBackdrop } from '../menu/LobbyBackdrop';
import { MENU } from '../menu/theme';
import { GlassReplayPlayer } from './GlassReplayPlayer';
import { ReplayBoard2D } from './ReplayBoard2D';
import type { ReplayPlayerActions } from './ReplayFileActions';

/** Both boards share navigation, feedback and playback state. */
export function ReplayPlayer({
  use3D,
  record,
  actions,
  initialCursor,
  children,
}: {
  use3D: boolean;
  record: ReplayRecord;
  actions: ReplayPlayerActions;
  initialCursor?: number | undefined;
  children?: ReactNode;
}) {
  const [failedRecordId, setFailedRecordId] = useState<string | null>(null);
  const show3D = use3D && ReplayTable3D !== null && failedRecordId !== record.header.id;
  return (
    <SafeAreaView
      testID={show3D ? 'replay-route-glass' : undefined}
      edges={show3D ? [] : ['top', 'left', 'right', 'bottom']}
      style={{ flex: 1, backgroundColor: MENU.void0 }}
    >
      <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.4 }} />
      <PlaybackProvider key={record.header.id} record={record} initialCursor={initialCursor}>
        <Main style={{ flex: 1 }}>
          {show3D ? (
            <GlassReplayPlayer
              actions={actions}
              onTableFailure={() => setFailedRecordId(record.header.id)}
            />
          ) : (
            <ReplayBoard2D actions={actions} />
          )}
        </Main>
      </PlaybackProvider>
      {children}
    </SafeAreaView>
  );
}
