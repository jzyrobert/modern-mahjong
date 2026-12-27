import { type Tile, emptyState, reduce, soloRulesFrom } from '@mahjong/game-logic';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSoloTransport } from './solo-transport';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('a concealed kong gives the user a full turn to use the replacement tile', () => {
  const dragons = [0, 1, 2, 3].map((copy) => ({ kind: 'honor', honor: 'Z', copy }) as Tile);
  const dealt = reduce(emptyState({ ...soloRulesFrom(), turnTimeoutMs: 20_000 }), {
    t: 'startHand',
    seed: 1,
    dealer: 0,
  }).state;
  const transport = createSoloTransport({
    playerId: 'p0',
    displayName: 'You',
    botSkills: ['passive', 'passive', 'passive'],
    seedState: { ...dealt, hands: { ...dealt.hands, 0: [...dragons, ...dealt.hands[0].slice(4)] } },
  });
  const events: string[] = [];
  transport.onMessage((m) => {
    if (m.t === 'delta') events.push(...m.events.map((e) => e.t));
  });

  vi.advanceTimersByTime(19_500);
  transport.send({
    t: 'action',
    action: { t: 'declareGangConcealed', seat: 0, tile: dragons[0]! },
  });
  vi.advanceTimersByTime(19_999);
  expect(events).toEqual(['gangDeclared']);
  vi.advanceTimersByTime(1);
  expect(events).toContain('discarded');
  transport.close();
});
