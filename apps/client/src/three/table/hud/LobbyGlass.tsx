import { LobbyGlassView } from '../../../ui/match/LobbyGlassView';
import type { LobbyGlassBaseProps } from '../../../ui/match/lobbyViewProps';
import {
  LOBBY_LANDSCAPE_FELT_BAND,
  LOBBY_PORTRAIT_FELT_BAND,
  LobbyTableBackdrop,
} from './LobbyTableBackdrop';

/**
 * 3D waiting-room wrapper kept inside `scenes.web.ts`'s async chunk.
 * Injects the live Three.js table backdrop and felt-band clearances into
 * the shared zero-Three `LobbyGlassView` DOM component.
 */
export type Lobby3DViewProps = LobbyGlassBaseProps;

export function LobbyGlass(props: Lobby3DViewProps) {
  return (
    <LobbyGlassView
      {...props}
      backdrop={(side) => <LobbyTableBackdrop side={side} />}
      feltBands={{
        landscape: LOBBY_LANDSCAPE_FELT_BAND,
        portrait: LOBBY_PORTRAIT_FELT_BAND,
      }}
    />
  );
}
