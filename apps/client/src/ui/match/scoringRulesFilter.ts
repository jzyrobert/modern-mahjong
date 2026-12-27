import {
  type ScoringRule,
  type ScoringRuleCategory,
  searchScoringRules,
} from '@mahjong/game-logic';

/** Display order for the category headings in `ScoringRulesSheet`. */
export const SCORING_CATEGORY_ORDER: readonly ScoringRuleCategory[] = [
  'win-condition',
  'composition',
  'honors',
  'shape',
  'blessing',
] as const;

export interface ScoringRuleGroup {
  category: ScoringRuleCategory;
  rules: ScoringRule[];
}

/**
 * Search `SCORING_RULES` via `@mahjong/game-logic`'s `searchScoringRules` and group
 * the matches in canonical category order (sorted ascending by faan within each category).
 */
export function filterScoringRulesByCategory(
  query: string,
  includeExtended: boolean,
): ScoringRuleGroup[] {
  const matched = searchScoringRules(query, { includeExtended });
  const groups: ScoringRuleGroup[] = [];
  for (const category of SCORING_CATEGORY_ORDER) {
    const rules = matched.filter((r) => r.category === category).sort((a, b) => a.faan - b.faan);
    if (rules.length > 0) {
      groups.push({ category, rules });
    }
  }
  return groups;
}
