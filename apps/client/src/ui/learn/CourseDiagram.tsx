import type { Honor } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { type I18n, useI18n } from '../../i18n';
import { TILE_GUIDE } from '../../i18n/tileGuide';
import { useLessonText } from '../../i18n/tutorial';
import { glass, MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import type { CourseStep } from './course';
import { type Face, faceTile } from './faces';

interface CourseDiagramProps {
  step: CourseStep;
  isDesktop: boolean;
  isLandscape: boolean;
  viewportWidth: number;
}

function groupCaption(
  { t, locale }: I18n,
  stepId: string,
  group: readonly Face[],
  groupIdx: number,
  totalGroups: number,
): string {
  const faceName = TILE_GUIDE[locale].name;
  const shortName = (face: Face) =>
    face.length === 1 ? t.learnHonorShort[face as Honor] : faceName(face);
  const suitFamily = { m: t.tilesFamilyMan, p: t.tilesFamilyPin, s: t.tilesFamilySou };
  if (stepId === 'wait-shapes') {
    return t.learnWaitShapes[groupIdx] ?? '';
  }
  if (group.length === 0) return '';
  const first = group[0];
  if (!first) return '';
  if (group.length === 1) return faceName(first);

  const allSame = group.every((f) => f === first);
  if (allSame && group.length === 2) {
    if (stepId === 'table-goal') return t.calcGroupPair;
    if (totalGroups >= 4) {
      return t.learnPairOf(shortName(first));
    }
    return faceName(first);
  }
  if (allSame && group.length >= 3) {
    if (first.length === 1) {
      if (stepId === 'practice-discard' || stepId === 'practice-win') {
        return faceName(first).replace(/ [a-z]/, (letter) => letter.toUpperCase());
      }
      return shortName(first);
    }
    return suitFamily[first[0] as 'm' | 'p' | 's'];
  }

  const suits = new Set<'m' | 'p' | 's'>();
  const honors: string[] = [];
  for (const f of group) {
    if (f.length === 2) {
      suits.add(f[0] as 'm' | 'p' | 's');
    } else {
      honors.push(shortName(f));
    }
  }

  if (honors.length === 0 && suits.size === 1) {
    const only = Array.from(suits)[0];
    if (totalGroups >= 4 && group.length === 2 && group[1] && only) {
      return locale === 'en'
        ? `${first[1]}–${group[1][1]} ${suitFamily[only]}`
        : `${faceName(first)[0]}、${faceName(group[1])}`;
    }
    return only ? suitFamily[only] : '';
  }

  const parts: string[] = [];
  for (const s of suits) parts.push(suitFamily[s]);
  for (const h of honors) {
    if (!parts.includes(h)) parts.push(h);
  }
  return parts.join(' + ');
}

function tileShortLabel(face: Face, singleSuit: boolean, faceName: (face: Face) => string): string {
  if (singleSuit && face.length === 2) {
    return face[1] ?? faceName(face);
  }
  return faceName(face);
}

/**
 * Responsive tile diagram for a course step.
 * - Multi-group hands (including 14-tile hands & mixed connected examples)
 *   render as compact grouped clusters with one caption per group.
 * - Rank-learning steps retain individual names/numbers per tile.
 * - Picture drills render large upright tiles with individual names hidden.
 */
export function CourseDiagram({ step, isDesktop, isLandscape, viewportWidth }: CourseDiagramProps) {
  const i18n = useI18n();
  const text = useLessonText();
  if (step.groups.length === 0) return null;

  const isPictureDrill = step.choices.some((c) =>
    c.tiles?.some((t) => step.groups.some((g) => g.includes(t))),
  );
  const isRankLearning = step.id === 'characters-suit' || step.id === 'honors-copies';
  const useCompactGroups = !isRankLearning && step.groups.length >= 2;

  if (useCompactGroups) {
    const isLongHand = step.groups.length >= 4;
    const tileW = isDesktop ? (isLongHand ? 42 : 48) : isLandscape ? 30 : 34;
    const tileH = isDesktop ? (isLongHand ? 58 : 66) : isLandscape ? 42 : 47;

    return (
      <View
        style={{
          ...glass({ quiet: true, radius: 14, flat: true }),
          paddingHorizontal: 10,
          paddingVertical: isLandscape ? 8 : 10,
          gap: isLandscape ? 6 : 8,
          alignItems: 'center',
        }}
      >
        <View
          style={{
            width: '100%',
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            alignItems: 'flex-start',
            columnGap: isLandscape ? 10 : 12,
            rowGap: isLandscape ? 6 : 8,
          }}
        >
          {step.groups.map((group, groupIdx) => (
            <View
              // biome-ignore lint/suspicious/noArrayIndexKey: static diagram groups in fixed lesson order
              key={`${step.id}-group-${groupIdx}`}
              style={{
                alignItems: 'center',
                gap: 4,
              }}
            >
              <View style={{ flexDirection: 'row', gap: 2 }}>
                {group.map((face, faceIdx) => (
                  <Tile
                    // biome-ignore lint/suspicious/noArrayIndexKey: static diagram tiles can repeat the same face
                    key={`${step.id}-g${groupIdx}-f${faceIdx}-${face}`}
                    tile={faceTile(face)}
                    width={tileW}
                    height={tileH}
                    elevation="hand"
                  />
                ))}
              </View>
              <Text
                style={[
                  TYPE.small,
                  {
                    fontSize: isDesktop ? 12 : 11,
                    lineHeight: 14,
                    fontWeight: '600',
                    color: MENU.text2,
                    textAlign: 'center',
                  },
                ]}
              >
                {groupCaption(i18n, step.id, group, groupIdx, step.groups.length)}
              </Text>
            </View>
          ))}
        </View>
        {step.caption ? (
          <Text
            style={[
              TYPE.sans,
              {
                fontSize: isDesktop ? 14 : 13,
                lineHeight: 17,
                fontWeight: '600',
                color: MENU.text,
                textAlign: 'center',
              },
            ]}
          >
            {text(step.caption)}
          </Text>
        ) : null}
      </View>
    );
  }

  // Individual-tile display (rank learning or single-group / picture drill).
  const isDenseRank = isRankLearning && step.id === 'characters-suit';
  const densePhoneGap = viewportWidth >= 390 ? 4 : viewportWidth >= 360 ? 3 : 2;
  const densePhoneW =
    viewportWidth >= 390
      ? 32
      : viewportWidth >= 360
        ? 30
        : Math.max(22, Math.floor((viewportWidth - 44 - densePhoneGap * 8) / 9));

  const tileW = isDesktop
    ? isDenseRank
      ? 52
      : 72
    : isLandscape
      ? isDenseRank
        ? 30
        : 42
      : isDenseRank
        ? densePhoneW
        : 56;
  const tileH = isDenseRank
    ? Math.round(tileW * (50 / 36))
    : isDesktop
      ? 100
      : isLandscape
        ? 58
        : 78;
  const tileGap = isDenseRank ? (isDesktop ? 8 : densePhoneGap) : isLandscape ? 8 : 10;

  return (
    <View
      style={{
        ...glass({ quiet: true, radius: 14, flat: true }),
        paddingHorizontal: isDenseRank && !isDesktop ? 10 : isLandscape ? 10 : 12,
        paddingVertical: isLandscape ? 10 : 12,
        gap: isLandscape ? 8 : 10,
        alignItems: 'center',
      }}
    >
      {step.groups.map((group, groupIdx) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: static diagram groups in fixed lesson order
          key={`${step.id}-group-${groupIdx}`}
          style={{
            width: '100%',
            flexDirection: 'row',
            flexWrap: isDenseRank ? 'nowrap' : 'wrap',
            justifyContent: 'center',
            gap: tileGap,
          }}
        >
          {group.map((face, faceIdx) => (
            <View
              // biome-ignore lint/suspicious/noArrayIndexKey: static diagram tiles can repeat the same face
              key={`${step.id}-g${groupIdx}-f${faceIdx}-${face}`}
              style={{
                alignItems: 'center',
                gap: 4,
                ...(isRankLearning ? { minWidth: tileW } : {}),
              }}
            >
              <Tile tile={faceTile(face)} width={tileW} height={tileH} elevation="hand" />
              {isRankLearning && !isPictureDrill ? (
                <Text
                  style={[
                    TYPE.small,
                    {
                      fontSize: 11,
                      lineHeight: 14,
                      fontWeight: '600',
                      color: MENU.text2,
                      textAlign: 'center',
                      maxWidth: isDenseRank ? tileW + 4 : tileW + 16,
                    },
                  ]}
                >
                  {tileShortLabel(face, isDenseRank, TILE_GUIDE[i18n.locale].name)}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ))}
      {step.caption ? (
        <Text
          style={[
            TYPE.sans,
            {
              fontSize: isDesktop ? 14 : 13,
              lineHeight: 17,
              fontWeight: '600',
              color: MENU.text,
              textAlign: 'center',
            },
          ]}
        >
          {text(step.caption)}
        </Text>
      ) : null}
    </View>
  );
}
