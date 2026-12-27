import type { Action, Seat } from '@mahjong/game-logic';
import type { RuleConfig, SessionBotKind } from '@mahjong/protocol';
import type { ReactNode } from 'react';
import type { JoinInfo } from '../../net/join-info';
import type { LobbyState } from '../../state/game';

export interface LobbyGlassBaseProps {
  rules: RuleConfig;
  lobby: LobbyState | null;
  seat: Seat | null;
  isHost: boolean;
  matchCode: string | null;
  joinInfo: JoinInfo | null;
  onAction: (action: Action) => void;
  onLeave: () => void;
  onSeatBot: (seat: Seat, kind: SessionBotKind) => void;
  onUnseatBot: (seat: Seat) => void;
  onTransferHost?: ((seat: Seat) => void) | undefined;
  onKickSeat?: ((seat: Seat) => void) | undefined;
}

export interface LobbyGlassViewProps extends LobbyGlassBaseProps {
  /** Injected only by the lazy 3D wrapper so the 2D web bundle never imports Three.js. */
  backdrop?: ((side: boolean) => ReactNode) | undefined;
  feltBands?: { landscape: number; portrait: number } | undefined;
}
