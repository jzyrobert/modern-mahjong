import { SESSION_BOT_LABELS, type SessionBotKind } from '@mahjong/protocol';

export interface BotDifficultyOption {
  kind: SessionBotKind;
  label: string;
  hint: string;
}

/**
 * Canonical bot difficulty picker rows shared across Solo, Classic Lobby,
 * Mobile Accordion Lobby, and 3D Glass Lobby (Easy → Standard → Smart → Master).
 */
export const BOT_DIFFICULTY_OPTIONS: readonly BotDifficultyOption[] = [
  {
    kind: 'passive',
    label: SESSION_BOT_LABELS.passive,
    hint: 'Discards the last drawn tile, never claims.',
  },
  {
    kind: 'simple',
    label: SESSION_BOT_LABELS.simple,
    hint: 'Drops the most isolated tile.',
  },
  {
    kind: 'heuristic',
    label: SESSION_BOT_LABELS.heuristic,
    hint: 'Minimises shanten + claims to improve.',
  },
  {
    kind: 'strong',
    label: SESSION_BOT_LABELS.strong,
    hint: 'Targets faan & yaku, counts live waits, defends & declares kongs.',
  },
];

export function labelForBotKind(kind: SessionBotKind | undefined): string {
  if (!kind) return SESSION_BOT_LABELS.simple;
  return SESSION_BOT_LABELS[kind] ?? SESSION_BOT_LABELS.simple;
}
