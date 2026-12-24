import {
  type Meld,
  type RuleConfig,
  type Tile,
  type WinContext,
  decomposeWinningHand,
  sortHand,
} from '@mahjong/game-logic';

export interface GroupedConcealedCluster {
  kind: 'run' | 'triplet' | 'gang' | 'pair' | 'singles' | 'raw';
  tiles: Tile[];
}

/**
 * Partition the concealed tiles of a resolved winning hand into optimal visual
 * clusters (sets + pair, seven pairs, or thirteen orphans) via
 * `decomposeWinningHand`. Open melds and concealed gangs live in `<MeldStrip />`,
 * so only concealed groups and the pair are returned here. Falls back safely to
 * a single sorted `'raw'` cluster if decomposition is unavailable or tile counts
 * differ.
 */
export function groupWinningConcealedTiles(
  concealed: readonly Tile[],
  melds: readonly Meld[] = [],
  rules?: Partial<RuleConfig>,
  win?: WinContext,
): GroupedConcealedCluster[] {
  if (concealed.length === 0) return [];
  const fallback: GroupedConcealedCluster[] = [{ kind: 'raw', tiles: sortHand(concealed) }];
  const decomp = decomposeWinningHand(concealed, melds, rules, win);
  if (!decomp) return fallback;

  let clusters: GroupedConcealedCluster[];
  if (decomp.kind === 'standard') {
    const concealedGroups = decomp.groups
      .filter((g) => !g.open && !g.concealedGang)
      .map((g) => ({ kind: g.type, tiles: g.tiles }));
    clusters = [...concealedGroups, { kind: 'pair', tiles: decomp.pair }];
  } else if (decomp.kind === 'seven-pairs') {
    clusters = decomp.pairs.map((pair) => ({ kind: 'pair', tiles: pair }));
  } else {
    clusters = [
      { kind: 'singles', tiles: decomp.singles },
      { kind: 'pair', tiles: decomp.pair },
    ];
  }

  const total = clusters.reduce((sum, c) => sum + c.tiles.length, 0);
  return total === concealed.length ? clusters : fallback;
}
