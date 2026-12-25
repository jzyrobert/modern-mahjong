import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { type Action, type GameState, emptyState, rankDiscards, reduce } from '../src/index.js';
import { SOLO_RULES, legalActions } from './invariants-driver.js';

/** Actions the diagram draws as `∅`: the phase that follows depends on what comes of them. */
const DECIDED_BY_OUTCOME = new Set<Action['t']>(['draw', 'declareClaim', 'resolveClaims']);

/** Win when possible, pass every other claim, and discard for the fastest hand. */
function greedyAction(state: GameState): Action {
  const legal = legalActions(state);
  const win = legal.find(
    (a) => a.t === 'declareWin' || (a.t === 'declareClaim' && a.claim.kind === 'hu'),
  );
  if (win) return win;
  if (state.phase === 'turn' && state.hasDrawn) {
    const { turn: seat, dealer, prevailingWind } = state;
    const [best] = rankDiscards({
      hand: state.hands[seat],
      exposedMelds: 0,
      yakuhai: { dealer, prevailingWind, seat },
    });
    return { t: 'discard', seat, tile: best!.tile };
  }
  return legal[0]!;
}

it('docs/state-diagram.md draws every phase change a match goes through, and no others', () => {
  // Listed by hand: no hand played here has an added kong that can be robbed.
  const seen = new Set(['turn --> awaitingClaims: declareGangPromoted']);
  let state = emptyState(SOLO_RULES);
  const step = (action: Action) => {
    const next = reduce(state, action, 0).state;
    if (next.phase !== state.phase) {
      const cause = DECIDED_BY_OUTCOME.has(action.t) ? '∅' : action.t;
      seen.add(`${state.phase} --> ${next.phase}: ${cause}`);
    }
    state = next;
  };
  // A win on a discard, a self-drawn win and an empty wall.
  for (const seed of [1, 3, 14]) {
    step({ t: 'startHand', seed });
    while (state.phase !== 'resolved') step(greedyAction(state));
  }

  const diagram = readFileSync(new URL('../../../docs/state-diagram.md', import.meta.url), 'utf8');
  const drawn = diagram.match(/^ {4}\w+ --> \w+: (\w+|∅)/gm)?.map((edge) => edge.trim());
  expect([...seen].sort()).toEqual(drawn?.sort());
});
