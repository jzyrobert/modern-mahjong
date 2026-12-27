import type { SessionBotKind } from '@mahjong/protocol';

/**
 * The bot tiers every lobby offers, easiest first. Their names and hints are
 * `botName` and `botHint` in `i18n/match.ts`.
 */
export const BOT_KINDS: readonly SessionBotKind[] = ['passive', 'simple', 'heuristic', 'strong'];
