import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { RULES_SHEET, patternDescription, patternLabel } from '../../i18n/patterns';
import { Main } from '../Main';
import { TryRuleLink } from '../calculator/TryRuleLink';
import { filterScoringRulesByCategory } from '../match/scoringRulesFilter';
import { ChevronLeftIcon } from '../menu/icons';
import { CONTROL_WEIGHT, MENU, TYPE, glass, heading } from '../menu/theme';
import { useBackButton } from '../useGoBack';
import { useIsLandscape } from '../useOrientation';
import { ReferenceDetailModal } from './ReferenceDetailModal';
import { ALL_REFERENCE_FACES, ReferenceFamilyGrid, localizedFamilyName } from './ReferenceGuide';
import { TilePocketCard } from './TilePocketCard';
import { FAMILIES, type Face } from './faces';

type FilterId = 'all' | number;
type ReferenceMode = 'lookup' | 'pocket';

interface GridMetrics {
  tileWidth: number;
  tileHeight: number;
  gap: number;
  maxGridWidth?: number;
}

function computeGridMetrics(width: number, isLandscape: boolean): GridMetrics {
  if (width >= 900) {
    return {
      tileWidth: 64,
      tileHeight: 89,
      gap: 10,
    };
  }
  if (isLandscape) {
    // 9 across where space permits, 44x61px minimum.
    const avail = Math.min(width, 960) - 32 - 28;
    const tileWidth = Math.min(64, Math.max(44, Math.floor((avail - 8 * 8) / 9)));
    const tileHeight = Math.max(61, Math.round(tileWidth * (89 / 64)));
    return {
      tileWidth,
      tileHeight,
      gap: 8,
    };
  }
  // Portrait phone (360x640+): 5 columns, 48x67px tiles, 8px gaps; suits wrap 5 + 4.
  return {
    tileWidth: 48,
    tileHeight: 67,
    gap: 8,
    maxGridWidth: 5 * 48 + 4 * 8,
  };
}

/**
 * Standalone `/tiles` route — physical-table tile lookup and pocket card.
 * Direct, bookmarkable, no introductory screen.
 */
export function ReferenceScreen() {
  const back = useBackButton();
  const { t, m, locale } = useI18n();
  const { width } = useWindowDimensions();
  const isLandscape = useIsLandscape();
  const [mode, setMode] = useState<ReferenceMode>('lookup');
  const [pocketHidden, setPocketHidden] = useState(false);
  const [filter, setFilter] = useState<FilterId>('all');
  const [selectedFace, setSelectedFace] = useState<Face | null>(null);
  const [scoringQuery, setScoringQuery] = useState('');
  const [includeExtendedScoring, setIncludeExtendedScoring] = useState(false);

  const scoringRules = useMemo(
    () =>
      filterScoringRulesByCategory(scoringQuery, includeExtendedScoring).flatMap((g) => g.rules),
    [scoringQuery, includeExtendedScoring],
  );

  const narrowPhone = width < 520;
  const compactHeader = width < 600;
  const grid = useMemo(() => computeGridMetrics(width, isLandscape), [width, isLandscape]);

  const visibleFamilies = useMemo(() => {
    if (filter === 'all') return FAMILIES;
    const fam = FAMILIES[filter];
    return fam ? [fam] : FAMILIES;
  }, [filter]);

  const navigableFaces = useMemo(
    () => (filter === 'all' ? ALL_REFERENCE_FACES : visibleFamilies.flatMap((f) => f.faces)),
    [filter, visibleFamilies],
  );

  const showChrome = !(mode === 'pocket' && pocketHidden);

  const renderFilterChip = (
    key: string,
    label: string,
    testID: string,
    selected: boolean,
    onPress: () => void,
  ) => (
    <Pressable
      key={key}
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      aria-pressed={selected}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: narrowPhone ? 8 : 14,
        paddingVertical: 6,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: selected ? MENU.goldEdge : MENU.hairline,
        backgroundColor: selected ? MENU.goldTint : pressed ? MENU.fillHi : MENU.fill,
        alignItems: 'center',
        justifyContent: 'center',
        ...(narrowPhone ? { flexBasis: '31%', flexGrow: 1 } : { flexShrink: 0 }),
      })}
    >
      <Text
        numberOfLines={1}
        style={{
          fontSize: narrowPhone ? 12 : 13,
          fontWeight: selected ? '700' : CONTROL_WEIGHT,
          color: selected ? MENU.gold : MENU.text,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );

  const renderSegment = (segMode: ReferenceMode, label: string, testID: string) => {
    const selected = mode === segMode;
    return (
      <Pressable
        testID={testID}
        onPress={() => setMode(segMode)}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        aria-pressed={selected}
        style={({ pressed }) => ({
          ...(compactHeader ? { flex: 1 } : { minWidth: 108, flexShrink: 0 }),
          minHeight: 44,
          paddingHorizontal: 14,
          borderRadius: 10,
          backgroundColor: selected ? MENU.gold : pressed ? MENU.fillHi : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        })}
      >
        <Text
          numberOfLines={1}
          style={{
            fontSize: 13,
            fontWeight: selected ? '700' : CONTROL_WEIGHT,
            color: selected ? MENU.goldInk : MENU.text,
          }}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
      <SafeAreaView style={{ flex: 1, backgroundColor: MENU.void0 }}>
        {showChrome && (
          <View
            style={{
              backgroundColor: MENU.void0,
              borderBottomWidth: 1,
              borderBottomColor: MENU.hairline,
              paddingHorizontal: narrowPhone ? 12 : 16,
              paddingTop: 6,
              paddingBottom: 10,
            }}
          >
            <View style={{ maxWidth: 960, width: '100%', alignSelf: 'center', gap: 8 }}>
              <View
                style={{
                  flexDirection: compactHeader ? 'column' : 'row',
                  alignItems: compactHeader ? 'stretch' : 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <Pressable
                    testID="tiles-back"
                    onPress={back.onPress}
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      minHeight: 44,
                      minWidth: 44,
                      paddingHorizontal: 10,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: MENU.hairline,
                      backgroundColor: pressed ? MENU.fillHi : MENU.fill,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                    })}
                  >
                    <ChevronLeftIcon size={12} color={MENU.text} />
                    <Text style={{ fontSize: 14, fontWeight: CONTROL_WEIGHT, color: MENU.text }}>
                      {back.label}
                    </Text>
                  </Pressable>

                  <Text style={{ fontSize: 15, color: MENU.text4 }} accessibilityElementsHidden>
                    ·
                  </Text>

                  <Text
                    style={heading(narrowPhone ? 18 : 22)}
                    accessibilityRole="header"
                    numberOfLines={1}
                  >
                    {t.tileReference}
                  </Text>
                </View>

                <View
                  style={{
                    flexDirection: 'row',
                    padding: 3,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: MENU.hairline,
                    backgroundColor: MENU.fill,
                    gap: 4,
                  }}
                >
                  {renderSegment('lookup', t.tilesLookup, 'lookup-mode')}
                  {renderSegment('pocket', t.tilesPocketCard, 'pocket-mode')}
                </View>
              </View>

              {mode === 'lookup' && (
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: narrowPhone ? 'wrap' : 'nowrap',
                    gap: 6,
                  }}
                >
                  {renderFilterChip('all', t.tilesAll, 'tile-filter-all', filter === 'all', () =>
                    setFilter('all'),
                  )}
                  {FAMILIES.map((family, index) =>
                    renderFilterChip(
                      family.id,
                      localizedFamilyName(family.id, family.name, t),
                      `tile-filter-${index}`,
                      filter === index,
                      () => setFilter(index),
                    ),
                  )}
                </View>
              )}
            </View>
          </View>
        )}

        <Main style={{ flex: 1 }}>
          {/* Keep Lookup mounted while in Pocket mode so filter & scroll position persist. */}
          <View style={{ flex: 1, display: mode === 'lookup' ? 'flex' : 'none' }}>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{
                paddingHorizontal: narrowPhone ? 12 : 16,
                paddingTop: 10,
                paddingBottom: 32,
              }}
              showsVerticalScrollIndicator={false}
            >
              <View style={{ maxWidth: 960, width: '100%', alignSelf: 'center', gap: 12 }}>
                <Text style={{ ...TYPE.small, color: MENU.text2, paddingHorizontal: 2 }}>
                  {t.tilesPhysicalSummary}
                </Text>

                {visibleFamilies.map((family) => (
                  <ReferenceFamilyGrid
                    key={family.id}
                    family={family}
                    theme="menu"
                    tileWidth={grid.tileWidth}
                    tileHeight={grid.tileHeight}
                    gap={grid.gap}
                    maxGridWidth={grid.maxGridWidth}
                    onSelectFace={setSelectedFace}
                  />
                ))}

                <View
                  style={{
                    ...glass({ quiet: true, radius: 14, flat: true }),
                    padding: 12,
                  }}
                >
                  <Text style={{ ...TYPE.small, color: MENU.text2, lineHeight: 18 }}>
                    {m.tileSetNotes}
                  </Text>
                </View>

                {/* Searchable Scoring Patterns Reference */}
                <View
                  testID="tiles-scoring-section"
                  style={{
                    ...glass({ radius: 14, flat: true }),
                    padding: 14,
                    gap: 10,
                  }}
                >
                  <Text style={heading(16)}>{t.tilesScoringSectionTitle}</Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <TextInput
                      testID="tiles-scoring-search"
                      value={scoringQuery}
                      onChangeText={setScoringQuery}
                      placeholder={t.scoringSearchPlaceholder}
                      placeholderTextColor={MENU.text3}
                      accessibilityLabel={t.scoringSearchPlaceholder}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={{
                        flex: 1,
                        minWidth: 180,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: MENU.hairline,
                        backgroundColor: MENU.fill,
                        color: MENU.text,
                        fontSize: 13,
                        fontWeight: '600',
                      }}
                    />
                    <Pressable
                      testID="tiles-scoring-extended-toggle"
                      accessibilityRole="switch"
                      accessibilityState={{ checked: includeExtendedScoring }}
                      aria-checked={includeExtendedScoring}
                      onPress={() => setIncludeExtendedScoring((prev) => !prev)}
                      style={({ pressed }) => ({
                        minHeight: 40,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: includeExtendedScoring ? MENU.goldEdge : MENU.hairline,
                        backgroundColor: includeExtendedScoring
                          ? MENU.goldTint
                          : pressed
                            ? MENU.fillHi
                            : MENU.fill,
                        justifyContent: 'center',
                      })}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: includeExtendedScoring ? '800' : CONTROL_WEIGHT,
                          color: includeExtendedScoring ? MENU.goldHi : MENU.text2,
                        }}
                      >
                        {RULES_SHEET[locale].extended(
                          t.scoringShowExtended,
                          includeExtendedScoring,
                        )}
                      </Text>
                    </Pressable>
                  </View>

                  {scoringRules.length === 0 ? (
                    <Text style={[TYPE.small, { color: MENU.text2, paddingVertical: 8 }]}>
                      {t.scoringSearchEmpty}
                    </Text>
                  ) : (
                    <View style={{ gap: 6 }}>
                      {scoringRules.map((rule) => (
                        <View
                          key={`${rule.name}-${rule.english}`}
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 9,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: MENU.hairline,
                            backgroundColor: MENU.fill,
                            gap: 3,
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                            }}
                          >
                            <Text style={{ fontSize: 13, fontWeight: '800', color: MENU.text }}>
                              {patternLabel(rule, locale)}
                            </Text>
                            <Text style={[TYPE.mono, { fontWeight: '800', color: MENU.goldHi }]}>
                              {`+${rule.faan} ${t.tenpaiFaanUnit}`}
                            </Text>
                          </View>
                          <Text style={[TYPE.small, { color: MENU.text2, lineHeight: 16 }]}>
                            {patternDescription(rule, locale)}
                          </Text>
                          <TryRuleLink ruleName={rule.name} color={MENU.goldHi} />
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              </View>
            </ScrollView>
          </View>

          {mode === 'pocket' && (
            <View style={{ flex: 1 }}>
              <TilePocketCard
                hidden={pocketHidden}
                onToggle={() => setPocketHidden((prev) => !prev)}
              />
            </View>
          )}
        </Main>
      </SafeAreaView>

      <ReferenceDetailModal
        face={selectedFace}
        faces={navigableFaces}
        onSelectFace={setSelectedFace}
        onClose={() => setSelectedFace(null)}
        theme="menu"
      />
    </View>
  );
}
