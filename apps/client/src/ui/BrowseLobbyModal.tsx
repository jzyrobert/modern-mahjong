import type { ListLobbiesResponse, LobbySummary, RuleConfig } from '@mahjong/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import { type LobbyListFilters, lobbyRuleBadges } from '../net/lobby-filters';
import { useTransport } from '../net/transport-context';
import { GhostButton, PrimaryButton } from './buttons';
import { COLORS } from './colors';
import { Modal } from './Modal';

interface BrowseLobbyModalProps {
  open: boolean;
  onClose: () => void;
  onJoin: (code: string, opts?: { asSpectator?: boolean }) => void;
}

type FetchStatus = 'idle' | 'loading' | 'error';
type FaanFilter = 'any' | RuleConfig['faanMin'];
type LengthFilter = 'any' | 'endless' | 'east' | 'full';

/**
 * Bottom-sheet modal listing public matches advertised by the server.
 * Fetches `GET /lobbies` with optional `?faanMin=&matchLength=&hasOpenSeat=`
 * filters and surfaces each lobby with host name, rule badges, open seat
 * count, and explicit Join / Watch buttons.
 */
export function BrowseLobbyModal({ open, onClose, onJoin }: BrowseLobbyModalProps) {
  const { fetchOpenLobbies } = useTransport();
  const { t, locale } = useI18n();
  const [lobbies, setLobbies] = useState<LobbySummary[]>([]);
  const [status, setStatus] = useState<FetchStatus>('idle');
  const [openOnly, setOpenOnly] = useState(false);
  const [faanFilter, setFaanFilter] = useState<FaanFilter>('any');
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('any');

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
      res = await fetchOpenLobbies(filters);
    } catch {
      if (requestIdRef.current !== reqId || controller?.signal.aborted) return;
      abortRef.current = null;
      setLobbies([]);
      setStatus('error');
      return;
    }
    if (requestIdRef.current !== reqId || controller?.signal.aborted) return;
    abortRef.current = null;
    if (res === null) {
      setLobbies([]);
      setStatus('error');
      return;
    }
    setLobbies(res.lobbies);
    setStatus('idle');
  }, [fetchOpenLobbies, openOnly, faanFilter, lengthFilter, cancelInFlight]);

  useEffect(() => {
    if (open) {
      void refresh();
      return () => {
        cancelInFlight();
      };
    }
    cancelInFlight();
    return undefined;
  }, [open, refresh, cancelInFlight]);

  return (
    <Modal open={open} onClose={onClose} title={t.browseOpenLobbies} placement="bottom">
      <View style={{ padding: 16, gap: 12, maxHeight: 560 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <Text style={{ fontSize: 12, color: COLORS.ink3, flex: 1 }}>{t.browseIntro}</Text>
          <GhostButton onPress={refresh}>{t.browseRefresh}</GhostButton>
        </View>

        {/* Lobby filter chips */}
        <View style={{ gap: 6 }} testID="lobby-browser-filters">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <FilterChip
              label={t.lobbyFilterOpenSeats}
              active={openOnly}
              role="checkbox"
              testID="lobby-filter-open-seats"
              onPress={() => setOpenOnly((v) => !v)}
            />
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t.browseFilterFaan}
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}
            >
              {(['any', 0, 1, 3, 5] as const).map((f) => (
                <FilterChip
                  key={String(f)}
                  label={
                    f === 'any' ? t.lobbyFilterAllFaan : locale === 'en' ? `${f}番+` : `${f} 番+`
                  }
                  active={faanFilter === f}
                  role="radio"
                  testID={`lobby-filter-faan-${f}`}
                  onPress={() => setFaanFilter(f)}
                />
              ))}
            </View>
          </View>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t.browseFilterLength}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}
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
                testID={`lobby-filter-length-${opt.value}`}
                onPress={() => setLengthFilter(opt.value)}
              />
            ))}
          </View>
        </View>

        <StatusBanner status={status} hasLobbies={lobbies.length > 0} />
        <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={{ gap: 8 }}>
          {lobbies.map((l) => (
            <LobbyRow
              key={l.code}
              lobby={l}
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
        </ScrollView>
      </View>
    </Modal>
  );
}

function FilterChip({
  label,
  active,
  role,
  testID,
  onPress,
}: {
  label: string;
  active: boolean;
  role: 'radio' | 'checkbox';
  testID: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole={role}
      accessibilityState={{ checked: active, selected: active }}
      aria-checked={active}
      style={({ pressed }) => ({
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? COLORS.red : COLORS.hairline,
        backgroundColor: active ? COLORS.accentSalmonSwatch : pressed ? COLORS.creamLow : 'white',
      })}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: active ? '800' : '600',
          color: active ? COLORS.red : COLORS.ink,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

interface StatusBannerProps {
  status: FetchStatus;
  hasLobbies: boolean;
}

/** Renders the loading / error / empty messaging slot above the list.
 *  Returns null when there's a populated list to show — the rows speak
 *  for themselves in that case. */
function StatusBanner({ status, hasLobbies }: StatusBannerProps) {
  const { t } = useI18n();
  if (status === 'error') {
    return (
      <View style={{ gap: 6, paddingVertical: 8 }}>
        <Text style={{ fontSize: 13, color: COLORS.red, fontWeight: '700' }}>
          {t.browseUnreachable}
        </Text>
        <Text style={{ fontSize: 12, color: COLORS.ink3 }}>{t.browseUnreachableHint}</Text>
      </View>
    );
  }
  if (status === 'loading' && !hasLobbies) {
    return (
      <Text style={{ fontSize: 13, color: COLORS.ink3, paddingVertical: 16 }}>
        {t.browseLoading}
      </Text>
    );
  }
  if (!hasLobbies) {
    return (
      <Text style={{ fontSize: 13, color: COLORS.ink3, paddingVertical: 8, fontStyle: 'italic' }}>
        {t.browseEmpty}
      </Text>
    );
  }
  return null;
}

interface LobbyRowProps {
  lobby: LobbySummary;
  onJoin: () => void;
  onWatch: () => void;
}

function LobbyRow({ lobby, onJoin, onWatch }: LobbyRowProps) {
  const { t, m } = useI18n();
  const seatsTaken = lobby.humanCount + lobby.botCount;
  const seatsOpen = lobby.totalSeats - seatsTaken;
  const canJoin = seatsOpen > 0;
  const badges = lobbyRuleBadges(lobby, { t, m });

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: COLORS.hairline,
        backgroundColor: COLORS.paperHi,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Text style={{ fontSize: 14, fontWeight: '900', color: COLORS.ink }} numberOfLines={1}>
            {lobby.hostName ?? t.browseNoHost}
          </Text>
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              color: COLORS.red,
              letterSpacing: 1.2,
            }}
          >
            #{lobby.code}
          </Text>
          {lobby.isInProgress ? (
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 6,
                backgroundColor: '#f0e3d0',
              }}
            >
              <Text style={{ fontSize: 9, fontWeight: '900', color: '#a16b1c', letterSpacing: 1 }}>
                {t.browsePlaying}
              </Text>
            </View>
          ) : null}
          {badges.map((badge) => (
            <View
              key={badge}
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 6,
                backgroundColor: COLORS.creamLow,
                borderWidth: 1,
                borderColor: COLORS.hairline,
              }}
            >
              <Text style={{ fontSize: 9, fontWeight: '800', color: COLORS.ink3 }}>{badge}</Text>
            </View>
          ))}
        </View>
        <Text style={{ fontSize: 11, color: COLORS.ink3 }}>
          {t.browseSeats({
            humans: lobby.humanCount,
            bots: lobby.botCount,
            open: seatsOpen,
            faanMin: lobby.rules.faanMin,
          })}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {canJoin ? <PrimaryButton onPress={onJoin}>{t.browseJoin}</PrimaryButton> : null}
        <GhostButton onPress={onWatch}>{t.browseWatch}</GhostButton>
      </View>
    </View>
  );
}
