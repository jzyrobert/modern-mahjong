import { buildWall, shuffle } from '@mahjong/game-logic';
import {
  type MatchSessionOptions,
  MatchSession as RandomlyDealtMatchSession,
} from '../src/index.js';

/**
 * Shuffles the wall from the seed `startHand` asks for, so a test knows every
 * hand in advance. As in production, players see a different seed.
 */
export class MatchSession extends RandomlyDealtMatchSession {
  constructor(opts: MatchSessionOptions = {}) {
    super({
      dealHand: (seed) => ({ seed: seed + 1_000_000, wall: shuffle(buildWall(), seed) }),
      ...opts,
    });
  }
}
