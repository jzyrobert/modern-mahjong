import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useGame } from '../../state/game';
import { Lobby3DView } from '../../three/entry';
import { resolveRenderer } from '../../three/renderer';
import { LobbyCopyProvider } from './LobbyCopy';
import { LobbyGlassView } from './LobbyGlassView';
import type { LobbyGlassBaseProps } from './lobbyViewProps';
import { useLobbyPrefsApply } from './useLobbyPrefsApply';

class Lobby3DErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  override state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('Lobby3DView failed; rendering 2D glass lobby:', error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

/** Keep the room controls, copy feedback and rule choices across renderer
 * changes. Only the optional 3D backdrop needs WebGL. */
export function LobbyView(props: LobbyGlassBaseProps) {
  useLobbyPrefsApply(props.lobby, props.seat, props.rules, props.onAction);
  const renderer = useGame((s) => s.settings.renderer);
  const room = <LobbyGlassView {...props} />;
  return (
    <LobbyCopyProvider key={props.matchCode}>
      {resolveRenderer(renderer) === '3d' && Lobby3DView ? (
        <Lobby3DErrorBoundary fallback={room}>
          <Lobby3DView {...props} />
        </Lobby3DErrorBoundary>
      ) : (
        room
      )}
    </LobbyCopyProvider>
  );
}
