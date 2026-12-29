import type { ListLobbiesResponse, LobbySummary, RuleConfig } from '@mahjong/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { useI18n } from '../i18n';
import { type LobbyListFilters, lobbyRuleBadges } from '../net/lobby-filters';
import { useTransport } from '../net/transport-context';
import { Modal } from './Modal';
import { isWideSheetViewport, sheetPlacementFor } from './match/sheetLayout';
import { FilterChip } from './menu/FilterChip';
import { GlassButton, GoldButton, Pill } from './menu/MenuButtons';
import { MENU, TYPE } from './menu/theme';

interface BrowseLobbyModalProps {
  open: boolean;
  onClose: () => void;
  onJoin: (code: string, opts?: { asSpectator?: boolean }) => void;
}

type FetchStatus = 'idle' | 'loading' | 'error';
type FaanFilter = 'any' | RuleConfig['faanMin'];
type LengthFilter = 'any' | 'endless' | 'east' | 'full';

/**
 * Adaptive glass modal listing public matches advertised by the server.
 * Fetches `GET /lobbies` with optional `?faanMin=&matchLength=&hasOpenSeat=`
 * filters and surfaces each lobby with host name, rule badges, open seat
 * count, and explicit Join / Watch buttons. Everything scrolls inside one
 * flex-shrinking body so tiny, landscape, and soft-keyboard viewports never
 * clip the filters or filled lobby row actions.
 */
export function BrowseLobbyModal({ open, onClose, onJoin }: BrowseLobbyModalProps) {
  const { fetchOpenLobbies } = useTransport();
  const { t, m } = useI18n();
  const { width, height } = useWindowDimensions();
  const isWide = isWideSheetViewport(width, height);
  const placement = sheetPlacementFor(width, height);
  const compact = width < 520 || height < 460;
  const stackRowActions = width < 480;

  const [lobbies, setLobbies] = useState<LobbySummary[]>([]);
  const [status, setStatus] = useState<FetchStatus>('idle');
  const [openOnly, setOpenOnly] = useState(false);
  const [faanFilter, setFaanFilter] = useState<FaanFilter>('any');
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('any');

  const filtered = openOnly || faanFilter !== 'any' || lengthFilter !== 'any';
  const groupStyle: ViewStyle = {
    flexDirection: stackRowActions ? 'column' : 'row',
    alignItems: stackRowActions ? 'stretch' : 'center',
    gap: 4,
  };
  const labelStyle = [TYPE.small, { color: MENU.text2, width: stackRowActions ? undefined : 108 }];
  const optionsStyle = {
    flexDirection: 'row',
    flexWrap: 'wrap',
    minWidth: 0,
    flexShrink: 1,
    gap: 6,
  } as const;
  const compactChip = {
    paddingHorizontal: stackRowActions ? 6 : 10,
    ...(compact ? { minHeight: 44, minWidth: 44 } : null),
  };

  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const cancelInFlight = useCallback(() => {
    requestIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const refresh = useCallback(async () => {
    cancelInFlight();
    const reqId = requestIdRef.current;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = controller;

    setStatus('loading');
    const filters: LobbyListFilters = {
      ...(openOnly ? { hasOpenSeat: true } : {}),
      ...(faanFilter !== 'any' ? { faanMin: faanFilter } : {}),
      ...(lengthFilter !== 'any' ? { matchLength: lengthFilter } : {}),
    };
    let res: ListLobbiesResponse | null;
    try {
      res = await fetchOpenLobbies(filters, { signal: controller?.signal });
    } catch {
      res = null;
    }
    // Ignore stale resolutions even if transport cancellation was unavailable.
    if (requestIdRef.current !== reqId) return;
    abortRef.current = null;
    setLobbies(res?.lobbies ?? []);
    setStatus(res ? 'idle' : 'error');
  }, [fetchOpenLobbies, openOnly, faanFilter, lengthFilter, cancelInFlight]);

  useEffect(() => {
    if (!open) return;
    // Only allow joining rooms that match the current filters.
    setLobbies([]);
    void refresh();
    return cancelInFlight;
  }, [open, refresh, cancelInFlight]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t.browseOpenLobbies}
      placement={placement}
      maxWidth={560}
    >
      <View
        style={{
          flexShrink: 1,
          minHeight: 0,
          ...(isWide ? { maxHeight: 620 } : {}),
        }}
      >
        <ScrollView
          style={{ flexShrink: 1, minHeight: 0 }}
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: compact ? 12 : 18,
            gap: compact ? 8 : 12,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <Text style={[TYPE.small, { color: MENU.text2, flex: 1 }]}>{t.browseIntro}</Text>
            <GlassButton size="sm" onPress={refresh} style={{ minHeight: 44, flexShrink: 0 }}>
              {t.browseRefresh}
            </GlassButton>
          </View>

          <View style={{ gap: 8 }} testID="lobby-browser-filters">
            <View
              style={{ ...optionsStyle, alignItems: 'center', justifyContent: 'space-between' }}
            >
              <FilterChip
                label={t.lobbyFilterOpenSeats}
                active={openOnly}
                role="checkbox"
                {...(compact ? { style: { minHeight: 44 } } : null)}
                testID="lobby-filter-open-seats"
                onPress={() => setOpenOnly((v) => !v)}
              />
              {filtered ? (
                <GlassButton
                  size="sm"
                  style={{ minHeight: 44 }}
                  onPress={() => {
                    setOpenOnly(false);
                    setFaanFilter('any');
                    setLengthFilter('any');
                  }}
                >
                  {t.resetFilters}
                </GlassButton>
              ) : null}
            </View>
            <View style={groupStyle}>
              <Text style={labelStyle}>{m.minFaan}</Text>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={m.minFaan}
                style={optionsStyle}
              >
                {/* The registry matches the table's minimum exactly. */}
                {(['any', 0, 1, 3, 5] as const).map((f) => (
                  <FilterChip
                    key={String(f)}
                    label={f === 'any' ? t.lobbyFilterAllFaan : String(f)}
                    accessibilityLabel={f === 'any' ? t.lobbyFilterAllFaan : m.faanCount(f)}
                    active={faanFilter === f}
                    role="radio"
                    style={compactChip}
                    testID={`lobby-filter-faan-${f}`}
                    onPress={() => setFaanFilter(f)}
                  />
                ))}
              </View>
            </View>
            <View style={groupStyle}>
              <Text style={labelStyle}>{m.matchLength}</Text>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={m.matchLength}
                style={optionsStyle}
              >
                {(
                  [
                    { value: 'any', label: t.lobbyFilterAllLengths },
                    { value: 'endless', label: t.browseLengthEndless },
                    { value: 'east', label: t.browseLengthEast },
                    { value: 'full', label: t.browseLengthFull },
                  ] as const
                ).map((opt) => (
                  <FilterChip
                    key={opt.value}
                    label={opt.label}
                    active={lengthFilter === opt.value}
                    role="radio"
                    style={compactChip}
                    testID={`lobby-filter-length-${opt.value}`}
                    onPress={() => setLengthFilter(opt.value)}
                  />
                ))}
              </View>
            </View>
          </View>

          <StatusBanner status={status} hasLobbies={lobbies.length > 0} filtered={filtered} />

          <View style={{ gap: 8 }}>
            {lobbies.map((l) => (
              <LobbyRow
                key={l.code}
                lobby={l}
                stacked={stackRowActions}
                onJoin={() => {
                  onJoin(l.code);
                  onClose();
                }}
                onWatch={() => {
                  onJoin(l.code, { asSpectator: true });
                  onClose();
                }}
              />
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

interface StatusBannerProps {
  status: FetchStatus;
  hasLobbies: boolean;
  filtered: boolean;
}

/** Renders the loading / error / empty messaging slot above the list.
 *  Returns null when there's a populated list to show — the rows speak
 *  for themselves in that case. */
function StatusBanner({ status, hasLobbies, filtered }: StatusBannerProps) {
  const { t } = useI18n();
  if (status === 'error') {
    return (
      <View
        style={{
          gap: 4,
          padding: 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: MENU.redEdge,
          backgroundColor: MENU.redTint,
        }}
      >
        <Text style={[TYPE.body, { fontSize: 13, color: MENU.redHi, fontWeight: '700' }]}>
          {t.browseUnreachable}
        </Text>
        <Text style={[TYPE.small, { color: MENU.text2 }]}>{t.browseUnreachableHint}</Text>
      </View>
    );
  }
  if (status === 'loading' && !hasLobbies) {
    return (
      <Text style={[TYPE.body, { fontSize: 13, color: MENU.text2, paddingVertical: 16 }]}>
        {t.browseLoading}
      </Text>
    );
  }
  if (!hasLobbies) {
    return (
      <View
        style={{
          padding: 14,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: MENU.hairlineSoft,
          backgroundColor: MENU.fill,
        }}
      >
        <Text style={[TYPE.body, { fontSize: 13, color: MENU.text2, fontStyle: 'italic' }]}>
          {filtered ? t.browseNoMatch : t.browseEmpty}
        </Text>
      </View>
    );
  }
  return null;
}

interface LobbyRowProps {
  lobby: LobbySummary;
  stacked: boolean;
  onJoin: () => void;
  onWatch: () => void;
}

function LobbyRow({ lobby, stacked, onJoin, onWatch }: LobbyRowProps) {
  const { t, m } = useI18n();
  const seatsTaken = lobby.humanCount + lobby.botCount;
  const seatsOpen = lobby.totalSeats - seatsTaken;
  const canJoin = seatsOpen > 0;
  const badges = lobbyRuleBadges(lobby, { t, m });

  return (
    <View
      style={{
        flexDirection: stacked ? 'column' : 'row',
        alignItems: stacked ? 'stretch' : 'center',
        gap: stacked ? 10 : 12,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: MENU.hairline,
        backgroundColor: 'rgba(20,46,37,0.72)',
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Text
            style={[
              TYPE.sans,
              {
                fontSize: 15,
                fontWeight: '700',
                color: MENU.text,
                flexShrink: 1,
                maxWidth: '100%',
              },
            ]}
            numberOfLines={1}
          >
            {lobby.hostName ?? t.browseNoHost}
          </Text>
          <Text
            style={[
              TYPE.mono,
              {
                fontSize: 12,
                fontWeight: '700',
                color: MENU.goldHi,
                letterSpacing: 1.2,
              },
            ]}
          >
            #{lobby.code}
          </Text>
          {lobby.isInProgress ? <Pill tone="gold">{t.browsePlaying}</Pill> : null}
          {badges.map((badge) => (
            <Pill key={badge} tone="neutral">
              {badge}
            </Pill>
          ))}
        </View>
        <Text style={[TYPE.small, { color: MENU.text2 }]}>
          {t.browseSeats({
            humans: lobby.humanCount,
            bots: lobby.botCount,
            open: seatsOpen,
            faanMin: lobby.rules.faanMin,
          })}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: stacked ? 'flex-end' : 'flex-start',
          gap: 8,
          flexShrink: 0,
        }}
      >
        {canJoin ? (
          <GoldButton size="sm" onPress={onJoin} style={{ minHeight: 44 }}>
            {t.browseJoin}
          </GoldButton>
        ) : null}
        <GlassButton size="sm" onPress={onWatch} style={{ minHeight: 44 }}>
          {t.browseWatch}
        </GlassButton>
      </View>
    </View>
  );
}
