import {
  type ExampleMeld,
  type Tile as MTile,
  type ScoringRule,
  type ScoringRuleCategory,
  tileId,
} from '@mahjong/game-logic';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  type LayoutChangeEvent,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useI18n } from '../../i18n';
import { patternDescription, patternName, patternNote, RULES_SHEET } from '../../i18n/patterns';
import { TryRuleLink } from '../calculator/TryRuleLink';
import { Modal } from '../Modal';
import { ChevronRightIcon } from '../menu/icons';
import { Tile } from '../Tile';
import { useReducedMotion } from '../tutorial/useReducedMotion';
import { SheetBody } from './SheetBody';
import { filterScoringRulesByCategory, SCORING_CATEGORY_ORDER } from './scoringRulesFilter';
import { EXAMPLE_TILE_GAP, exampleTileWidth } from './sheetLayout';
import { GLASS_SHEET, microLabel } from './sheetTheme';
import { useSheetPlacement } from './useSheetPlacement';

const G = GLASS_SHEET;

interface ScoringRulesSheetProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Bottom-sheet wrapper around the full scoring catalog. Opens from the
 * ☰ menu's "Scoring rules" row. Each entry pairs the 中文 name +
 * English gloss + fan value with a one-line trigger description and a
 * worked example — the concealed tiles, any exposed melds, and the
 * highlighted winning tile.
 *
 * The catalog itself lives in `@mahjong/game-logic/scoring-catalog`
 * so the names + fan values stay in lockstep with `scoring.ts`. This
 * component is purely presentational.
 */
export function ScoringRulesSheet({ open, onClose }: ScoringRulesSheetProps) {
  const { t, locale } = useI18n();
  const text = RULES_SHEET[locale];
  // Glass accordion: the first category starts open, the rest fold to
  // their header row (title, fan range, chevron).
  const [openCat, setOpenCat] = useState<ScoringRuleCategory | null>(
    SCORING_CATEGORY_ORDER[0] ?? null,
  );
  // Search opens every matching group. Players can fold individual
  // results without losing their place in the unfiltered catalog.
  const [folded, setFolded] = useState<ScoringRuleCategory[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [includeExtended, setIncludeExtended] = useState(true);
  const placement = useSheetPlacement();
  const hasSearch = searchQuery.trim().length > 0;
  const groups = useMemo(
    () => filterScoringRulesByCategory(searchQuery, includeExtended),
    [searchQuery, includeExtended],
  );
  return (
    <Modal
      open={open}
      title={t.menuScoringRules}
      onClose={onClose}
      placement={placement}
      maxWidth={620}
    >
      <SheetBody
        testID="scoring-rules-body"
        contentContainerStyle={{
          padding: 14,
          paddingBottom: 28,
          gap: 10,
        }}
      >
        <Text
          style={{
            fontSize: 13,
            color: G.text2,
            fontWeight: '500',
            lineHeight: 18,
            marginBottom: 4,
          }}
        >
          {text.intro}
        </Text>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <TextInput
            testID="scoring-rules-search"
            value={searchQuery}
            onChangeText={(value) => {
              setFolded([]);
              setSearchQuery(value);
            }}
            placeholder={t.scoringSearchPlaceholder}
            placeholderTextColor={G.text3}
            accessibilityLabel={t.scoringSearchPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              flex: 1,
              minWidth: 180,
              minHeight: 44,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: G.border,
              backgroundColor: G.surface,
              color: G.text,
              fontSize: 16,
              fontWeight: '600',
            }}
          />
          <Pressable
            testID="scoring-rules-extended-toggle"
            accessibilityRole="switch"
            accessibilityState={{ checked: includeExtended }}
            aria-checked={includeExtended}
            onPress={() => {
              setFolded([]);
              setIncludeExtended((prev) => !prev);
            }}
            style={({ pressed }) => ({
              minHeight: 44,
              justifyContent: 'center',
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: includeExtended ? G.goldBorder : G.border,
              backgroundColor: includeExtended ? G.goldTint : pressed ? G.surfaceHi : G.surface,
            })}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: includeExtended ? '800' : '600',
                color: includeExtended ? G.gold : G.text2,
              }}
            >
              {text.extended(t.scoringShowExtended, includeExtended)}
            </Text>
          </Pressable>
        </View>
        {groups.length === 0 ? (
          <Text
            testID="scoring-rules-empty"
            style={{
              fontSize: 13,
              fontWeight: '600',
              color: G.text2,
              paddingVertical: 12,
              textAlign: 'center',
            }}
          >
            {t.scoringSearchEmpty}
          </Text>
        ) : null}
        {groups.map(({ category: cat, rules }) => {
          const meta = text.categories[cat];
          const expanded = hasSearch ? !folded.includes(cat) : openCat === cat;
          const lo = rules[0]?.faan ?? 0;
          const hi = rules[rules.length - 1]?.faan ?? lo;
          return (
            <View
              key={cat}
              style={{
                borderRadius: 14,
                borderWidth: 1,
                borderColor: expanded ? G.goldBorder : G.border,
                backgroundColor: G.surface,
                overflow: 'hidden',
              }}
            >
              <Pressable
                onPress={() => {
                  if (!hasSearch) setOpenCat(expanded ? null : cat);
                  else
                    setFolded((prev) =>
                      expanded ? [...prev, cat] : prev.filter((id) => id !== cat),
                    );
                }}
                accessibilityRole="button"
                accessibilityLabel={meta.title}
                accessibilityState={{ expanded }}
                aria-expanded={expanded}
                testID={`scoring-cat-${cat}`}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  minHeight: 48,
                  backgroundColor: pressed ? G.surfaceHi : 'transparent',
                })}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={microLabel(expanded ? G.gold : G.text)}>{meta.title}</Text>
                  <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: G.text2 }}>
                    {expanded
                      ? meta.subtitle
                      : text.patterns(rules.length, text.faan(lo === hi ? lo : `${lo}–${hi}`))}
                  </Text>
                </View>
                <View
                  aria-hidden
                  style={{ transform: [{ rotate: expanded ? '-90deg' : '90deg' }] }}
                >
                  <ChevronRightIcon size={14} color={expanded ? G.gold : G.text2} />
                </View>
              </Pressable>
              {expanded ? (
                <Expand>
                  {rules.map((r) => (
                    <RuleCard key={`${r.name}-${r.english}`} rule={r} onClose={onClose} />
                  ))}
                </Expand>
              ) : null}
            </View>
          );
        })}
      </SheetBody>
      <View style={{ height: 8 }} />
    </Modal>
  );
}

/** How long an opened section takes to settle in (opacity + 8 px rise). */
const EXPAND_MS = 220;

/**
 * The glass accordion's opened body: mounts at opacity 0 / 8 px down
 * and settles over `EXPAND_MS` (transform / opacity only), instead of
 * snapping open (round-5 settings critic). Instant under reduced
 * motion.
 */
function Expand({ children }: { children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const progress = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  useEffect(() => {
    if (reduce) {
      progress.setValue(1);
      return;
    }
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: EXPAND_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [progress, reduce]);
  return (
    <Animated.View
      style={{
        gap: 8,
        paddingHorizontal: 10,
        paddingBottom: 10,
        opacity: progress,
        transform: [
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}

function RuleCard({ rule, onClose }: { rule: ScoringRule; onClose: () => void }) {
  const { locale } = useI18n();
  return (
    <View
      style={{
        gap: 8,
        padding: 12,
        backgroundColor: 'rgba(0,0,0,0.22)',
        borderColor: G.hairline,
        borderWidth: 1,
        borderRadius: 12,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Text
          style={{
            fontFamily: G.serif,
            fontWeight: '700',
            fontSize: 17,
            color: G.text,
          }}
        >
          {patternName(rule.name, locale)}
        </Text>
        {locale === 'en' ? (
          <Text
            style={{
              fontSize: 12,
              fontWeight: '600',
              color: G.text2,
            }}
          >
            {rule.english}
          </Text>
        ) : null}
        <View style={{ flex: 1 }} />
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 999,
            backgroundColor: G.goldTint,
            borderColor: G.goldBorder,
            borderWidth: 1,
          }}
        >
          <Text style={microLabel(G.gold)}>+{RULES_SHEET[locale].faan(rule.faan)}</Text>
        </View>
      </View>
      <Text
        style={{
          fontSize: 12,
          fontWeight: '500',
          color: G.text2,
          lineHeight: 17,
        }}
      >
        {patternDescription(rule, locale)}
      </Text>
      <ExampleHand
        concealed={rule.example.concealed}
        melds={rule.example.melds}
        winningTile={rule.example.winningTile}
        note={patternNote(rule, locale)}
      />
      <TryRuleLink ruleName={rule.name} color={G.gold} onNavigate={onClose} />
    </View>
  );
}

interface ExampleHandProps {
  concealed: MTile[];
  melds: ExampleMeld[];
  winningTile: MTile;
  note?: string | undefined;
}

/**
 * Renders an example hand as: a row of concealed-tile faces, the
 * highlighted winning tile separated by a small gap, and any exposed
 * melds laid out underneath. No interactivity — this is pure
 * documentation. The tiles size themselves to the row
 * (`exampleTileWidth`) so a 14-tile hand stays on one line down to a
 * 320 px viewport instead of wrapping.
 */
function ExampleHand({ concealed, melds, winningTile, note }: ExampleHandProps) {
  const { locale } = useI18n();
  const [rowW, setRowW] = useState(0);
  const pad = 8;
  const tileW = exampleTileWidth(rowW - 2 * pad, concealed.length);
  const tileH = Math.round((tileW * 34) / 24);
  const onLayout = (e: LayoutChangeEvent) => setRowW(e.nativeEvent.layout.width);
  return (
    <View style={{ gap: 6 }}>
      <View
        onLayout={onLayout}
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: EXAMPLE_TILE_GAP,
          padding: 8,
          borderRadius: 10,
          backgroundColor: G.feltCard,
          borderWidth: 1,
          borderColor: G.feltCardBorder,
        }}
      >
        {concealed.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static example hand tiles in positional order
          <Tile key={`c-${i}-${tileId(t)}`} tile={t} width={tileW} height={tileH} />
        ))}
        <View style={{ width: 6 }} />
        <View
          style={{
            padding: 2,
            borderRadius: 4,
            backgroundColor: 'rgba(216,168,90,0.22)',
            borderColor: G.gold,
            borderWidth: 1,
            boxShadow: '0 0 10px rgba(216,168,90,0.5)',
          }}
        >
          <Tile tile={winningTile} width={tileW} height={tileH} />
        </View>
      </View>
      {melds.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {melds.map((m, i) => (
            <View
              // biome-ignore lint/suspicious/noArrayIndexKey: melds are append-only per example
              key={`m-${i}`}
              style={{
                flexDirection: 'row',
                gap: 1,
                backgroundColor: G.feltCard,
                borderColor: G.feltCardBorder,
                borderWidth: 1,
                borderRadius: 8,
                padding: 4,
              }}
            >
              {m.tiles.map((t, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static example meld tiles in positional order
                <Tile key={`m-${i}-${j}-${tileId(t)}`} tile={t} width={20} height={28} />
              ))}
              <Text
                style={{
                  fontSize: 8,
                  fontWeight: '700',
                  color: G.text2,
                  alignSelf: 'flex-end',
                  paddingLeft: 4,
                  letterSpacing: 1,
                }}
              >
                {RULES_SHEET[locale].melds[m.kind]}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {note ? (
        <Text
          style={{
            fontSize: 11,
            fontWeight: '500',
            color: G.text3,
            fontStyle: 'italic',
          }}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}
