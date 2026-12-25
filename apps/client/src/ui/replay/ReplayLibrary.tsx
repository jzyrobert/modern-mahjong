import { SEATS, type Seat } from '@mahjong/game-logic';
import type { Tile as MTile } from '@mahjong/game-logic';
import type { CloudReplayListItem } from '@mahjong/protocol';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { resolveServerHost } from '../../net/server-host';
import {
  type SharedReplayMode,
  type SharedReplaySort,
  deleteSharedReplay,
  fetchSharedReplays,
  formatCommunityReplayMeta,
  triggerRawReplayDownload,
  uploadCloudReplay,
} from '../../replay/cloud';
import {
  getReplayDeleteCopy,
  listReplayDeleteTokens,
  removeReplayDeleteToken,
} from '../../replay/deleteTokens';
import { canDownloadLocalReplay, downloadLocalReplayJson } from '../../replay/exportFile';
import { REPLAY_FILTERS, type ReplayFilter, filterReplayHeaders } from '../../replay/filter';
import {
  approximateStorageBytes,
  clearAll,
  deleteRecord,
  listHeaders,
  loadRecord,
} from '../../replay/storage';
import type { ReplayHeader } from '../../replay/types';
import { winnerOf } from '../../replay/winner';
import { useGame } from '../../state/game';
import { ReplayShelf3D } from '../../three/entry';
import { hasWebGL2, resolveRenderer } from '../../three/renderer';
import { Tile } from '../Tile';
import { type Position, SEAT_COLOR } from '../match/seatColor';
import { GlassCard } from '../menu/GlassCard';
import { GlassSheet } from '../menu/GlassSheet';
import { LobbyBackdrop } from '../menu/LobbyBackdrop';
import { DangerButton, GlassButton, GoldButton, Pill } from '../menu/MenuButtons';
import { Reveal } from '../menu/Reveal';
import { WindEmblem } from '../menu/WindEmblem';
import { ChevronLeftIcon, ImportIcon, PlayIcon, TrashIcon } from '../menu/icons';
import { HOVER_TRANSITION, MENU, TYPE, glass, heading } from '../menu/theme';
import { useGoBack } from '../useGoBack';
import { SEAT_WIND_GLYPH } from '../winds';
import { ConfirmDeleteSheet } from './ConfirmDeleteSheet';
import { ReplayImportModal } from './ReplayImportModal';
import { playerName } from './events';
import { ExportIcon, ShareLinkIcon } from './icons';
import {
  COMMUNITY_REPLAYS_PAGE_SIZE,
  formatCommunityCountLabel,
  mergeCommunityReplayPages,
} from './libraryHelpers';
import { summarise, summaryLine } from './summary';

/**
 * Replay library — the lobby's dark-glass theme without the 3D scene.
 * Each saved match is a glass row anchored by the winner's wind-emblem
 * tile with seat-coloured score chips and a gold ★ WON pin when the
 * local seat carried the match. Rows group into bilingual date
 * sections (`今日 · TODAY`, `以前 · EARLIER`, …).
 *
 * No new state — `listHeaders()` / `deleteRecord()` are the same
 * storage hooks the previous list used. Accessible names are kept for
 * the replay specs: heading "Replays", "← Lobby", "Import replays",
 * the `Auto-record replays: on|off` switch, `Open replay from <date>`
 * rows, "Delete replay", and the SOLO / ONLINE / LAN badges.
 */
export function ReplayLibrary() {
  const router = useRouter();
  const backToLobby = useGoBack('/');
  const { t, locale } = useI18n();
  const deleteCopy = getReplayDeleteCopy(locale);
  const [tab, setTab] = useState<'local' | 'community'>('local');
  const [headers, setHeaders] = useState<readonly ReplayHeader[]>(() => listHeaders());
  const [storageBytes, setStorageBytes] = useState<number>(() => approximateStorageBytes());
  const [importOpen, setImportOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [filter, setFilter] = useState<ReplayFilter>('all');
  const [query, setQuery] = useState('');
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [deleteTokens, setDeleteTokens] = useState<Record<string, string>>(() =>
    listReplayDeleteTokens(),
  );
  const [confirmUnshareId, setConfirmUnshareId] = useState<string | null>(null);
  const [unsharingId, setUnsharingId] = useState<string | null>(null);
  const [communityNotice, setCommunityNotice] = useState<string | null>(null);
  const [communitySort, setCommunitySort] = useState<SharedReplaySort>('recent');
  const [communityMode, setCommunityMode] = useState<'all' | SharedReplayMode>('all');
  const [communityMinFaan, setCommunityMinFaan] = useState<0 | 3 | 6>(0);
  const [communityQuery, setCommunityQuery] = useState('');
  const [communityState, setCommunityState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | {
        status: 'ready';
        replays: readonly CloudReplayListItem[];
        totalCount: number;
        hasMore: boolean;
        loadingMore: boolean;
        loadMoreError: string | null;
      }
  >({ status: 'idle' });
  const communityReqSeqRef = useRef(0);
  const autoRecord = useGame((s) => s.settings.autoRecordReplays);
  const setSettings = useGame((s) => s.setSettings);
  const { height } = useWindowDimensions();

  const loadCommunity = useCallback(
    async (
      q: string,
      sort: SharedReplaySort,
      mode: 'all' | SharedReplayMode,
      minFaan: 0 | 3 | 6,
    ) => {
      const reqId = ++communityReqSeqRef.current;
      setCommunityState({ status: 'loading' });
      const res = await fetchSharedReplays({
        host: resolveServerHost(),
        q,
        sort,
        mode: mode === 'all' ? undefined : mode,
        minFaan: minFaan > 0 ? minFaan : undefined,
        limit: COMMUNITY_REPLAYS_PAGE_SIZE,
        offset: 0,
      });
      if (reqId !== communityReqSeqRef.current) return;
      if (res.ok) {
        setCommunityState({
          status: 'ready',
          replays: res.replays,
          totalCount: res.totalCount,
          hasMore: res.hasMore,
          loadingMore: false,
          loadMoreError: null,
        });
      } else {
        setCommunityState({ status: 'error', message: res.error });
      }
    },
    [],
  );

  const loadMoreCommunity = useCallback(async () => {
    if (
      communityState.status !== 'ready' ||
      !communityState.hasMore ||
      communityState.loadingMore
    ) {
      return;
    }
    const reqId = communityReqSeqRef.current;
    const offset = communityState.replays.length;
    setCommunityState((prev) =>
      prev.status === 'ready' ? { ...prev, loadingMore: true, loadMoreError: null } : prev,
    );
    const res = await fetchSharedReplays({
      host: resolveServerHost(),
      q: communityQuery,
      sort: communitySort,
      mode: communityMode === 'all' ? undefined : communityMode,
      minFaan: communityMinFaan > 0 ? communityMinFaan : undefined,
      limit: COMMUNITY_REPLAYS_PAGE_SIZE,
      offset,
    });
    if (reqId !== communityReqSeqRef.current) return;
    if (res.ok) {
      setCommunityState((prev) => {
        if (prev.status !== 'ready') return prev;
        const merged = mergeCommunityReplayPages(prev.replays, res.replays);
        return {
          status: 'ready',
          replays: merged,
          totalCount: Math.max(merged.length, res.totalCount),
          hasMore: res.hasMore && res.replays.length > 0,
          loadingMore: false,
          loadMoreError: null,
        };
      });
    } else {
      setCommunityState((prev) =>
        prev.status === 'ready' ? { ...prev, loadingMore: false, loadMoreError: res.error } : prev,
      );
    }
  }, [communityState, communityQuery, communitySort, communityMode, communityMinFaan]);

  useEffect(() => {
    if (tab !== 'community') return;
    setDeleteTokens(listReplayDeleteTokens());
    setConfirmUnshareId(null);
    const handle = setTimeout(
      () => {
        void loadCommunity(communityQuery, communitySort, communityMode, communityMinFaan);
      },
      communityQuery.length > 0 ? 220 : 0,
    );
    return () => clearTimeout(handle);
  }, [tab, communityQuery, communitySort, communityMode, communityMinFaan, loadCommunity]);

  const onUnshareCommunityReplay = useCallback(
    async (id: string) => {
      const token = deleteTokens[id];
      if (!token || unsharingId !== null) return;
      setUnsharingId(id);
      setCommunityNotice(null);
      const res = await deleteSharedReplay(resolveServerHost(), id, token);
      setUnsharingId(null);
      if (res.ok || res.status === 404) {
        removeReplayDeleteToken(id);
        setDeleteTokens(listReplayDeleteTokens());
        setConfirmUnshareId(null);
        setCommunityState((prev) => {
          if (prev.status !== 'ready') return prev;
          const remaining = prev.replays.filter((r) => r.id !== id);
          return {
            ...prev,
            replays: remaining,
            totalCount: Math.max(remaining.length, prev.totalCount - 1),
          };
        });
        setCommunityNotice(deleteCopy.deletedNotice);
        setTimeout(() => setCommunityNotice(null), 2800);
      } else {
        setConfirmUnshareId(null);
        setCommunityNotice(res.error);
      }
    },
    [deleteTokens, unsharingId, deleteCopy.deletedNotice],
  );

  const refresh = useCallback(() => {
    setHeaders(listHeaders());
    setStorageBytes(approximateStorageBytes());
  }, []);
  // The player opens on top of this screen and can delete or save replays.
  useFocusEffect(refresh);
  const onClearAllConfirmed = useCallback(() => {
    setConfirmClearOpen(false);
    clearAll();
    refresh();
  }, [refresh]);
  const onOpenReplay = (id: string) => {
    router.push(`/replays/${id}`);
  };
  const onShareReplay = useCallback(async (id: string) => {
    const rec = loadRecord(id);
    if (!rec) {
      setShareToast('Replay could not be read from storage.');
      setTimeout(() => setShareToast(null), 2800);
      return;
    }
    setShareToast('Uploading share link…');
    const res = await uploadCloudReplay(rec, { host: resolveServerHost() });
    if (!res.ok) {
      setShareToast(res.error);
      setTimeout(() => setShareToast(null), 3500);
      return;
    }
    if (res.deleteToken) {
      setDeleteTokens(listReplayDeleteTokens());
    }
    try {
      await Clipboard.setStringAsync(res.shareUrl);
      setShareToast('Share link copied to clipboard');
    } catch {
      setShareToast(res.shareUrl);
    }
    setTimeout(() => setShareToast(null), 3000);
  }, []);

  const onDownloadLocalReplay = useCallback(
    (id: string) => {
      const rec = loadRecord(id);
      if (!rec) {
        setShareToast('Replay could not be read from storage.');
        setTimeout(() => setShareToast(null), 2800);
        return;
      }
      const res = downloadLocalReplayJson(rec);
      if (res.ok) {
        setShareToast(t.replaysDownloadedToast);
        setTimeout(() => setShareToast(null), 2600);
      }
    },
    [t.replaysDownloadedToast],
  );
  const localDownloadAvailable = canDownloadLocalReplay();

  const filteredHeaders = useMemo(
    () => filterReplayHeaders(headers, filter, query),
    [headers, filter, query],
  );
  const groups = useMemo(() => groupByDate(filteredHeaders), [filteredHeaders]);
  const summary = useMemo(() => summarise(headers), [headers]);
  const empty = headers.length === 0;

  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
      {/* Empty shelf: no scattered backs (the shelf illustration is the
          focal object) and the warm glow aims at the centred card. */}
      <LobbyBackdrop scene={false} backs={!empty} glow={empty ? EMPTY_GLOW : undefined} />
      <SafeAreaView style={{ flex: 1, backgroundColor: 'transparent' }} edges={['top', 'bottom']}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            paddingBottom: empty ? 28 : 60,
            maxWidth: 960,
            width: '100%',
            alignSelf: 'center',
            // Lets the empty state centre itself in whatever is left
            // under the header + ribbon instead of leaving a void.
            flexGrow: 1,
          }}
          showsVerticalScrollIndicator={false}
        >
          <Hero
            count={headers.length}
            summary={summary}
            onBack={backToLobby}
            onImport={() => setImportOpen(true)}
          />
          <Reveal index={0} style={{ paddingHorizontal: 20 }}>
            <View
              accessibilityRole="tablist"
              style={{
                flexDirection: 'row',
                gap: 6,
                marginBottom: 10,
              }}
            >
              {(
                [
                  { id: 'local', label: t.replaysTabLocal },
                  { id: 'community', label: t.replaysTabCommunity },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <Pressable
                    key={item.id}
                    testID={`replays-tab-${item.id}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    aria-selected={active}
                    onPress={() => setTab(item.id)}
                    style={({ pressed }) => ({
                      paddingHorizontal: 14,
                      paddingVertical: 7,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: active ? MENU.goldEdge : MENU.hairline,
                      backgroundColor: active ? MENU.goldTint : pressed ? MENU.fillHi : MENU.fill,
                    })}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: active ? '800' : '600',
                        color: active ? MENU.goldHi : MENU.text2,
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {tab === 'local' ? (
              <>
                <AutoRecordRibbon
                  enabled={autoRecord}
                  onToggle={() => setSettings({ autoRecordReplays: !autoRecord })}
                />
                {!empty ? (
                  <>
                    <StorageBar
                      count={headers.length}
                      bytes={storageBytes}
                      onClearAll={() => setConfirmClearOpen(true)}
                    />
                    <FilterBar
                      filter={filter}
                      onFilterChange={setFilter}
                      query={query}
                      onQueryChange={setQuery}
                    />
                    {shareToast ? (
                      <Text
                        testID="replay-share-toast"
                        style={[
                          TYPE.small,
                          { color: MENU.goldHi, paddingHorizontal: 4, paddingTop: 4 },
                        ]}
                      >
                        {shareToast}
                      </Text>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : (
              <CommunityControls
                query={communityQuery}
                onQueryChange={setCommunityQuery}
                sort={communitySort}
                onSortChange={setCommunitySort}
                mode={communityMode}
                onModeChange={setCommunityMode}
                minFaan={communityMinFaan}
                onMinFaanChange={setCommunityMinFaan}
                recentLabel={t.replaysSortRecent}
                viewsLabel={t.replaysSortViews}
                faanSortLabel={t.replaysSortFaan}
                placeholder={t.replaysCommunitySearchPlaceholder}
                modeLabels={{
                  all: t.replaysFilterModeAll,
                  online: t.replaysFilterModeOnline,
                  solo: t.replaysFilterModeSolo,
                  lan: t.replaysFilterModeLan,
                }}
                faanLabels={{
                  0: t.replaysFilterFaanAny,
                  3: t.replaysFilterFaan3,
                  6: t.replaysFilterFaan6,
                }}
              />
            )}
          </Reveal>
          {tab === 'community' ? (
            <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
              {communityState.status === 'loading' || communityState.status === 'idle' ? (
                <GlassCard hover={false} style={{ padding: 20, alignItems: 'center' }}>
                  <Text style={TYPE.small}>Loading shared replays…</Text>
                </GlassCard>
              ) : communityState.status === 'error' ? (
                <GlassCard hover={false} style={{ padding: 20, alignItems: 'center', gap: 10 }}>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: MENU.text }}>
                    {t.replaysCommunityOffline}
                  </Text>
                  <Text style={[TYPE.small, { textAlign: 'center' }]}>
                    {communityState.message}
                  </Text>
                  <GlassButton
                    size="sm"
                    onPress={() =>
                      void loadCommunity(
                        communityQuery,
                        communitySort,
                        communityMode,
                        communityMinFaan,
                      )
                    }
                  >
                    Retry
                  </GlassButton>
                </GlassCard>
              ) : communityState.replays.length === 0 ? (
                <GlassCard hover={false} style={{ padding: 20, alignItems: 'center', gap: 8 }}>
                  <Text style={[TYPE.body, { textAlign: 'center' }]}>
                    {t.replaysCommunityEmpty}
                  </Text>
                </GlassCard>
              ) : (
                <>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingHorizontal: 4,
                    }}
                  >
                    <Text
                      testID="community-replays-count"
                      style={[TYPE.small, { color: MENU.text2 }]}
                    >
                      {formatCommunityCountLabel(
                        communityState.replays.length,
                        communityState.totalCount,
                        t,
                      )}
                    </Text>
                    {communityNotice ? (
                      <Text
                        testID="community-replays-notice"
                        style={[TYPE.small, { color: MENU.goldHi }]}
                      >
                        {communityNotice}
                      </Text>
                    ) : null}
                  </View>
                  {communityState.replays.map((item) => {
                    const metaBadge = formatCommunityReplayMeta(item);
                    const hasDeleteToken = Boolean(deleteTokens[item.id]);
                    const isConfirming = confirmUnshareId === item.id;
                    const isDeleting = unsharingId === item.id;
                    return (
                      <View
                        key={item.id}
                        style={{
                          ...glass({ radius: 14 }),
                          flexDirection: 'row',
                          alignItems: 'center',
                          overflow: 'hidden',
                        }}
                      >
                        <Pressable
                          testID={`community-replay-${item.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Open shared replay ${item.title ?? item.id}`}
                          onPress={() =>
                            router.push(`/replays?share=${encodeURIComponent(item.id)}`)
                          }
                          style={({ pressed }) => ({
                            flex: 1,
                            minWidth: 0,
                            padding: 14,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 12,
                            opacity: pressed ? 0.9 : 1,
                          })}
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                            <Text
                              style={{ fontSize: 14, fontWeight: '800', color: MENU.text }}
                              numberOfLines={1}
                            >
                              {item.title ?? `Shared match #${item.id.slice(0, 6)}`}
                            </Text>
                            <Text style={TYPE.small}>
                              {`${new Date(item.createdAt).toLocaleDateString()} · ${formatBytes(item.sizeBytes)}${metaBadge ? ` · ${metaBadge}` : ''}`}
                            </Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Pill tone="gold">{`${item.views} ${t.replaysViewsSuffix}`}</Pill>
                            <PlayIcon size={14} color={MENU.goldHi} />
                          </View>
                        </Pressable>
                        <Pressable
                          testID="download-cloud-replay"
                          accessibilityRole="button"
                          accessibilityLabel={`${t.replaysDownloadJson} ${item.title ?? item.id}`}
                          onPress={() => triggerRawReplayDownload(resolveServerHost(), item.id)}
                          style={({ pressed }) => ({
                            paddingHorizontal: 12,
                            paddingVertical: 14,
                            borderLeftWidth: 1,
                            borderLeftColor: MENU.hairline,
                            backgroundColor: pressed ? MENU.fillHi : 'transparent',
                          })}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '800', color: MENU.goldHi }}>
                            {t.replaysDownloadJson}
                          </Text>
                        </Pressable>
                        {hasDeleteToken ? (
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              borderLeftWidth: 1,
                              borderLeftColor: MENU.hairline,
                            }}
                          >
                            <Pressable
                              testID={`community-replay-delete-${item.id}`}
                              accessibilityRole="button"
                              accessibilityLabel={
                                isConfirming
                                  ? `${deleteCopy.confirmUnshare} ${item.title ?? item.id}`
                                  : `${deleteCopy.unshare} ${item.title ?? item.id}`
                              }
                              disabled={isDeleting}
                              onPress={() => {
                                if (isConfirming) {
                                  void onUnshareCommunityReplay(item.id);
                                } else {
                                  setConfirmUnshareId(item.id);
                                }
                              }}
                              style={({ pressed }) => ({
                                paddingHorizontal: 11,
                                paddingVertical: 14,
                                backgroundColor: isConfirming
                                  ? 'rgba(177,77,58,0.22)'
                                  : pressed
                                    ? MENU.fillHi
                                    : 'transparent',
                                opacity: isDeleting ? 0.6 : 1,
                              })}
                            >
                              <Text style={{ fontSize: 11, fontWeight: '800', color: '#eb8f80' }}>
                                {isDeleting
                                  ? deleteCopy.unsharing
                                  : isConfirming
                                    ? deleteCopy.confirmUnshare
                                    : deleteCopy.unshare}
                              </Text>
                            </Pressable>
                            {isConfirming && !isDeleting ? (
                              <Pressable
                                testID={`community-replay-delete-cancel-${item.id}`}
                                accessibilityRole="button"
                                accessibilityLabel={deleteCopy.cancel}
                                onPress={() => setConfirmUnshareId(null)}
                                style={({ pressed }) => ({
                                  paddingHorizontal: 9,
                                  paddingVertical: 14,
                                  borderLeftWidth: 1,
                                  borderLeftColor: MENU.hairline,
                                  backgroundColor: pressed ? MENU.fillHi : 'transparent',
                                })}
                              >
                                <Text
                                  style={{ fontSize: 11, fontWeight: '700', color: MENU.text2 }}
                                >
                                  {deleteCopy.cancel}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                  {communityState.loadMoreError ? (
                    <Text style={[TYPE.small, { color: '#eb8f80', textAlign: 'center' }]}>
                      {communityState.loadMoreError}
                    </Text>
                  ) : null}
                  {communityState.hasMore ? (
                    <View style={{ alignItems: 'center', paddingTop: 6 }}>
                      <GlassButton
                        size="sm"
                        testID="community-replays-load-more"
                        disabled={communityState.loadingMore}
                        onPress={() => void loadMoreCommunity()}
                      >
                        {communityState.loadingMore
                          ? t.replaysCommunityLoadingMore
                          : t.replaysCommunityLoadMore}
                      </GlassButton>
                    </View>
                  ) : null}
                </>
              )}
            </View>
          ) : empty ? (
            <View
              style={{
                flex: 1,
                justifyContent: 'center',
                paddingHorizontal: 20,
                // A focal card at the optical centre (a little above the
                // geometric middle) of the space under the ribbon, with
                // the parlour gradient showing around it. (A card that
                // filled the phone column was a full-height slab with
                // the scene a third of the way down and 200 px of dead
                // glass under the button.)
                paddingBottom: Math.round(height * 0.1),
              }}
            >
              <Reveal index={1}>
                <EmptyState onImport={() => setImportOpen(true)} />
              </Reveal>
            </View>
          ) : filteredHeaders.length === 0 ? (
            <View style={{ paddingHorizontal: 20, paddingTop: 24, alignItems: 'center' }}>
              <GlassCard hover={false} style={{ padding: 20, alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: '800', color: MENU.text }}>
                  No matching replays
                </Text>
                <Text style={[TYPE.small, { textAlign: 'center' }]}>
                  Try clearing the search query or switching filter chips.
                </Text>
              </GlassCard>
            </View>
          ) : (
            groups.map((g, gi) =>
              g.headers.length === 0 ? null : (
                <Reveal key={g.id} index={gi + 1} style={{ paddingHorizontal: 20 }}>
                  <Section group={g}>
                    {g.headers.map((h) => (
                      <ReplayRow
                        key={h.id}
                        header={h}
                        onOpen={() => onOpenReplay(h.id)}
                        onShare={() => void onShareReplay(h.id)}
                        onDownload={
                          localDownloadAvailable ? () => onDownloadLocalReplay(h.id) : undefined
                        }
                        onDeleted={refresh}
                      />
                    ))}
                  </Section>
                </Reveal>
              ),
            )
          )}
        </ScrollView>
      </SafeAreaView>
      <ReplayImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          setImportOpen(false);
          refresh();
        }}
      />
      <GlassSheet
        open={confirmClearOpen}
        title="Clear all replays?"
        onClose={() => setConfirmClearOpen(false)}
        maxWidth={420}
      >
        <View style={{ padding: 16, gap: 14 }}>
          <Text style={TYPE.body}>
            This removes all {headers.length} saved replay{headers.length === 1 ? '' : 's'} (
            {formatBytes(storageBytes)}) from this device. There is no undo.
          </Text>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
            <GlassButton size="sm" onPress={() => setConfirmClearOpen(false)}>
              Cancel
            </GlassButton>
            <DangerButton
              size="sm"
              onPress={onClearAllConfirmed}
              accessibilityLabel="Confirm clear all replays"
            >
              Clear all
            </DangerButton>
          </View>
        </View>
      </GlassSheet>
    </View>
  );
}

// ─── Hero ──────────────────────────────────────────────────────────

const HERO_PHONE_BREAKPOINT = 480;
/**
 * Width of the top-right strip the root FULLSCREEN / DISMISS chip
 * occupies on landscape phones: the glass pill (`FullscreenPrompt`,
 * 12 px pads + glyph + 10 px / 1.6-tracked label ≈ 124 px) plus its
 * 8 px margin, plus a 12 px gap — so the Import button's right edge
 * sits 12 px left of the chip instead of parked at a 236 px band.
 */
const CHIP_STRIP_W = 124 + 8 + 12;
/** Glow centre behind the centred empty-state card. */
const EMPTY_GLOW = { x: 0.5, y: 0.55 };

function Hero({
  count,
  summary,
  onBack,
  onImport,
}: {
  count: number;
  summary: { wins: number; losses: number; draws: number; streak: number };
  onBack: () => void;
  onImport: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const phone = width <= HERO_PHONE_BREAKPOINT;
  // Landscape phones (web) show the root FULLSCREEN / DISMISS chip in
  // the top-right corner (`FullscreenPrompt`: landscape && height <
  // 600). Leave that strip free instead of pushing the whole header
  // down — the Import button slides left of it and the row keeps its
  // normal top padding.
  const chipStrip = Platform.OS === 'web' && width > height && height < 600 ? CHIP_STRIP_W : 0;
  const title = (
    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <Text style={[TYPE.label, { color: MENU.gold }]}>Library</Text>
      <Text accessibilityRole="header" style={heading(phone ? 34 : 44)}>
        Replays
      </Text>
      <Text style={TYPE.body}>{summaryLine(count, summary)}</Text>
    </View>
  );
  // Icon + "Lobby"; the accessible name keeps the legacy "← Lobby".
  const back = (
    <GlassButton
      size="sm"
      onPress={onBack}
      accessibilityLabel="← Lobby"
      icon={<ChevronLeftIcon size={10} color={MENU.text2} />}
    >
      Lobby
    </GlassButton>
  );
  const importBtn = (
    <GoldButton
      onPress={onImport}
      size={phone ? 'md' : 'lg'}
      full={phone}
      icon={<ImportIcon size={16} color={MENU.goldInk} />}
    >
      Import replays
    </GoldButton>
  );

  if (phone) {
    return (
      <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 14, gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {back}
          <View style={{ flex: 1 }}>{importBtn}</View>
        </View>
        {title}
      </View>
    );
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 18,
        paddingHorizontal: 20,
        paddingRight: chipStrip || 20,
        paddingTop: chipStrip ? 12 : 24,
        paddingBottom: 18,
      }}
    >
      {back}
      {title}
      <View style={{ minWidth: 200 }}>{importBtn}</View>
    </View>
  );
}

// ─── Auto-record ribbon ────────────────────────────────────────────

function AutoRecordRibbon({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="switch"
      accessibilityState={{ checked: enabled }}
      aria-checked={enabled}
      accessibilityLabel={`Auto-record replays: ${enabled ? 'on' : 'off'}`}
      style={({ pressed }) => ({
        ...glass({ quiet: true, radius: 14 }),
        marginBottom: 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        ...(pressed ? { backgroundColor: 'rgba(24,34,28,0.7)' } : {}),
      })}
    >
      <View
        style={{
          width: 38,
          height: 22,
          borderRadius: 999,
          backgroundColor: enabled ? MENU.gold : MENU.fill,
          borderColor: enabled ? MENU.goldEdge : MENU.hairline,
          borderWidth: 1,
          padding: 2,
          flexDirection: 'row',
          justifyContent: enabled ? 'flex-end' : 'flex-start',
          ...HOVER_TRANSITION,
        }}
      >
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 999,
            backgroundColor: enabled ? MENU.goldInk : MENU.text2,
          }}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: '800', color: MENU.text }}>
          Auto-record every match
        </Text>
        <Text style={[TYPE.small, { marginTop: 2 }]}>
          {enabled
            ? 'On — saves every match after each hand. Oldest replays prune past quota.'
            : 'Off — save matches manually from the in-match menu.'}
        </Text>
      </View>
    </Pressable>
  );
}

// ─── Empty state ───────────────────────────────────────────────────

/** Reference tile width of the empty-state shelf on wide viewports. */
export const WIDE_TILE_W = 58;

function EmptyState({ onImport }: { onImport: () => void }) {
  const { width, height } = useWindowDimensions();
  const rendererSetting = useGame((s) => s.settings.renderer);
  // Under the 3D renderer the shelf is a real scene (`ReplayShelf3D`)
  // so no classic flat tile art sits inside the 3D flow; classic and
  // native keep the SVG / `Tile` illustration.
  const shelf3d =
    Platform.OS === 'web' &&
    ReplayShelf3D !== null &&
    resolveRenderer(rendererSetting) === '3d' &&
    hasWebGL2();
  // Landscape phones are wide but short — keep the compact card there.
  const wide = width > 720 && height >= 600;
  // Phones: as wide as the card's content box allows (the 3D shelf
  // canvas is 8.6 tile widths across; 20 px card + 20 px page inset
  // each side), so the tiles are the card's focal object. Wide: the
  // shelf spans most of the 620 px card's content box (`WIDE_TILE_W`
  // × 8.6 ≈ 500 px) — at 44 px the seven tiles read as a 380 px strip
  // adrift in the card (round-5 menu critic: "small and aliased").
  const tileWidth = wide ? WIDE_TILE_W : Math.max(30, Math.min(44, Math.floor((width - 80) / 8.6)));
  return (
    <GlassCard
      hover={false}
      style={{
        paddingHorizontal: wide ? 32 : 20,
        paddingTop: wide ? 26 : 18,
        paddingBottom: wide ? 26 : 20,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        marginTop: 8,
        // A focal object, not a full-width band, on wide viewports.
        maxWidth: wide ? 620 : undefined,
        width: '100%',
        alignSelf: 'center',
      }}
    >
      {shelf3d && ReplayShelf3D ? (
        <ReplayShelf3D tileWidth={tileWidth} />
      ) : (
        <ShelfIllustration tileWidth={tileWidth} />
      )}
      <Text style={{ fontSize: wide ? 18 : 16, fontWeight: '800', color: MENU.text }}>
        Nothing on the shelf yet
      </Text>
      <Text style={[TYPE.body, { textAlign: 'center', maxWidth: 420 }]}>
        Hit "Save this match" from the in-match menu, or flip auto-record on so every match records
        automatically. Replays can also be pasted in from another device.
      </Text>
      <GlassButton size="sm" onPress={onImport} icon={<ImportIcon size={14} color={MENU.text2} />}>
        Paste a replay
      </GlassButton>
    </GlassCard>
  );
}

// Placeholder for face-down tiles — only the back skin paints.
const SHELF_BACK: MTile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
const SHELF_WINDS = ['東', '南', '西'] as const;

/**
 * The "empty shelf": a shallow arc of seven tiles resting on a soft
 * shadow pool — dim face-down backs at the ends, the three wind
 * emblems face-up in the middle. Pure decoration.
 */
function ShelfIllustration({ tileWidth }: { tileWidth: number }) {
  const tileHeight = Math.round(tileWidth * 1.32);
  const slots = [-3, -2, -1, 0, 1, 2, 3];
  return (
    <View
      style={{
        alignItems: 'center',
        justifyContent: 'flex-end',
        height: tileHeight + 26,
        width: '100%',
        marginBottom: 2,
      }}
    >
      <View
        style={{
          position: 'absolute',
          bottom: 4,
          width: tileWidth * 6.2,
          height: tileHeight * 0.4,
          borderRadius: 999,
          backgroundColor: 'rgba(0,0,0,0.34)',
          boxShadow: '0px 6px 30px 18px rgba(0,0,0,0.34)',
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 5 }}>
        {slots.map((u) => {
          const wind = SHELF_WINDS[u + 1];
          const lift = u * u * 2.2;
          if (wind) {
            return (
              <View key={u} style={{ marginBottom: lift, transform: [{ rotate: `${u * 5}deg` }] }}>
                <WindEmblem wind={wind} size={tileWidth} />
              </View>
            );
          }
          const outer = Math.abs(u) === 3;
          return (
            <View key={u} style={{ marginBottom: lift, opacity: outer ? 0.5 : 0.72 }}>
              <Tile
                tile={SHELF_BACK}
                faceDown
                width={tileWidth}
                height={tileHeight}
                rotate={u * 5}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
}

// ─── Section ───────────────────────────────────────────────────────

function Section({ group, children }: { group: DateGroup; children: React.ReactNode }) {
  const matchWord = group.headers.length === 1 ? 'match' : 'matches';
  return (
    <View style={{ paddingTop: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'baseline',
          gap: 10,
          paddingTop: 14,
          paddingBottom: 8,
        }}
      >
        <Text style={[TYPE.serif, { fontSize: 15, color: MENU.goldHi }]}>{group.cn}</Text>
        <Text style={[TYPE.label, { fontSize: 10, letterSpacing: 1.8 }]}>{group.en}</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: MENU.hairlineSoft }} />
        <Text style={[TYPE.label, { fontSize: 10, letterSpacing: 1.8, color: MENU.text3 }]}>
          {group.headers.length} {matchWord}
        </Text>
      </View>
      {children}
    </View>
  );
}

// ─── Match row ─────────────────────────────────────────────────────

const JOIN_BADGE: Record<
  ReplayHeader['joinKind'],
  { label: string; tone: 'gold' | 'neutral' | 'success' }
> = {
  online: { label: 'ONLINE', tone: 'gold' },
  solo: { label: 'SOLO', tone: 'neutral' },
  lan: { label: 'LAN', tone: 'success' },
};

function ReplayRow({
  header,
  onOpen,
  onShare,
  onDownload,
  onDeleted,
}: {
  header: ReplayHeader;
  onOpen: () => void;
  onShare: () => void;
  onDownload?: (() => void) | undefined;
  onDeleted: () => void;
}) {
  const winner = winnerOf(header);
  const localWon = winner !== null && winner.seat === header.localSeat;
  const isDraw = winner === null;
  const badge = JOIN_BADGE[header.joinKind];
  const dateLabel = new Date(header.startedAt).toLocaleString();
  const durationLabel = formatDuration(header.durationMs);
  const positions = useMemo(() => positionMapFor(header.localSeat), [header.localSeat]);
  const [hovered, setHovered] = useState(false);
  const { width } = useWindowDimensions();
  const narrow = width < 560;

  const [confirmDelete, setConfirmDelete] = useState(false);
  const onDelete = () => setConfirmDelete(true);
  const doDelete = () => {
    setConfirmDelete(false);
    deleteRecord(header.id);
    onDeleted();
  };

  return (
    <>
      <ConfirmDeleteSheet
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={doDelete}
      />
      <View
        style={{
          ...glass({ radius: 16 }),
          backgroundColor: 'transparent',
          borderColor: localWon ? MENU.goldEdge : MENU.hairline,
          flexDirection: 'row',
          alignItems: 'stretch',
          marginBottom: 10,
          overflow: 'hidden',
          ...HOVER_TRANSITION,
          transform: [{ translateY: hovered ? -2 : 0 }],
        }}
      >
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`Open replay from ${dateLabel}`}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          style={({ pressed }) => ({
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            gap: 14,
            alignItems: 'stretch',
            padding: 14,
            backgroundColor: pressed ? 'rgba(24,34,28,0.75)' : MENU.glassBg,
          })}
        >
          <View style={{ width: 60, flexShrink: 0, alignItems: 'center', gap: 6 }}>
            {winner ? (
              <WindEmblem wind={SEAT_WIND_GLYPH[winner.seat]} size={38} />
            ) : (
              <View
                style={{
                  width: 38,
                  height: 38 * 1.32,
                  borderRadius: 6,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: MENU.fill,
                  borderColor: MENU.hairline,
                  borderWidth: 1,
                }}
              >
                <Text style={{ fontSize: 20, fontWeight: '800', color: MENU.text4 }}>—</Text>
              </View>
            )}
            {localWon ? <Pill tone="gold">★ WON</Pill> : isDraw ? <Pill>DRAW</Pill> : null}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Pill tone={badge.tone}>{badge.label}</Pill>
              <Text style={{ fontSize: 13, fontWeight: '800', color: MENU.text }}>{dateLabel}</Text>
              <View style={{ flex: 1 }} />
              <Text style={TYPE.small}>
                {header.handsPlayed} hand{header.handsPlayed === 1 ? '' : 's'} · {durationLabel}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {SEATS.map((seat) => (
                <ScoreChip
                  key={seat}
                  seat={seat}
                  header={header}
                  position={positions[seat]}
                  isWinner={winner !== null && seat === winner.seat}
                />
              ))}
            </View>
          </View>
        </Pressable>
        <View
          style={{
            flexDirection: narrow ? 'column' : 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            flexShrink: 0,
            paddingLeft: 12,
            paddingRight: 14,
            paddingVertical: 14,
            backgroundColor: MENU.glassBg,
          }}
        >
          <Pressable
            onPress={onShare}
            accessibilityRole="button"
            accessibilityLabel={`Share link for replay from ${dateLabel}`}
            hitSlop={6}
            style={({ pressed }) => ({
              width: 32,
              height: 32,
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: pressed ? MENU.goldEdge : MENU.hairlineSoft,
              backgroundColor: pressed ? MENU.goldTint : 'transparent',
            })}
          >
            <ShareLinkIcon size={14} color={MENU.text2} />
          </Pressable>
          {onDownload ? (
            <Pressable
              testID="download-local-replay"
              onPress={onDownload}
              accessibilityRole="button"
              accessibilityLabel={`Download JSON for replay from ${dateLabel}`}
              hitSlop={6}
              style={({ pressed }) => ({
                width: 32,
                height: 32,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: pressed ? MENU.goldEdge : MENU.hairlineSoft,
                backgroundColor: pressed ? MENU.goldTint : 'transparent',
              })}
            >
              <ExportIcon size={14} color={MENU.text2} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={onDelete}
            accessibilityRole="button"
            accessibilityLabel="Delete replay"
            hitSlop={6}
            style={({ pressed }) => ({
              width: 32,
              height: 32,
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: pressed ? MENU.redEdge : MENU.hairlineSoft,
              backgroundColor: pressed ? MENU.redTint : 'transparent',
            })}
          >
            <TrashIcon size={14} color={MENU.text3} />
          </Pressable>
          <Pressable
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={`Play replay from ${dateLabel}`}
            hitSlop={6}
            style={({ pressed }) => ({
              width: 32,
              height: 32,
              borderRadius: 999,
              backgroundColor: pressed ? MENU.goldEdge : MENU.goldTint,
              borderColor: MENU.goldEdge,
              borderWidth: 1,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <PlayIcon size={14} color={MENU.goldHi} />
          </Pressable>
        </View>
      </View>
    </>
  );
}

function ScoreChip({
  seat,
  header,
  position,
  isWinner,
}: {
  seat: Seat;
  header: ReplayHeader;
  position: Position;
  isWinner: boolean;
}) {
  const player = header.players[seat];
  const score = header.finalScoreboard[seat] ?? 0;
  const isYou = header.localSeat === seat;
  const name = playerName(header, seat);
  const sign = score >= 0 ? '+' : '';
  const seatColor = SEAT_COLOR[position];
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: isWinner ? seatColor : MENU.fill,
        borderColor: isWinner ? seatColor : MENU.hairlineSoft,
        borderWidth: 1,
      }}
    >
      <Text
        style={[
          TYPE.serif,
          { fontSize: 13, lineHeight: 14, color: isWinner ? 'white' : MENU.goldHi },
        ]}
      >
        {SEAT_WIND_GLYPH[seat]}
      </Text>
      <Text
        style={{
          fontSize: 11,
          fontWeight: '800',
          letterSpacing: 0.2,
          color: isWinner ? 'white' : MENU.text2,
        }}
        numberOfLines={1}
      >
        {isYou ? `${name} (you)` : name}
      </Text>
      <Text
        style={[
          TYPE.mono,
          {
            fontWeight: '800',
            fontSize: 10,
            color: isWinner ? 'white' : score >= 0 ? '#7fd6a3' : '#e59a8b',
          },
        ]}
      >
        {sign}
        {score}
      </Text>
    </View>
  );
}

// ─── Helpers ───────────────────────────────────────────────────────

interface DateGroup {
  id: 'TODAY' | 'YESTERDAY' | 'THIS_WEEK' | 'EARLIER';
  cn: string;
  en: string;
  headers: ReplayHeader[];
}

const GROUP_ORDER: DateGroup['id'][] = ['TODAY', 'YESTERDAY', 'THIS_WEEK', 'EARLIER'];
const GROUP_CN: Record<DateGroup['id'], string> = {
  TODAY: '今日',
  YESTERDAY: '昨天',
  THIS_WEEK: '本週',
  EARLIER: '以前',
};

function groupByDate(headers: readonly ReplayHeader[]): DateGroup[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: Record<DateGroup['id'], ReplayHeader[]> = {
    TODAY: [],
    YESTERDAY: [],
    THIS_WEEK: [],
    EARLIER: [],
  };
  for (const h of headers) {
    const d = new Date(h.startedAt);
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((today - dayStart) / 86_400_000);
    let id: DateGroup['id'];
    if (days <= 0) id = 'TODAY';
    else if (days === 1) id = 'YESTERDAY';
    else if (days <= 6) id = 'THIS_WEEK';
    else id = 'EARLIER';
    buckets[id].push(h);
  }
  return GROUP_ORDER.map((id) => ({
    id,
    cn: GROUP_CN[id],
    en: id.replace('_', ' '),
    headers: buckets[id],
  }));
}

const POSITION_CYCLE: readonly Position[] = ['bottom', 'right', 'top', 'left'];
function positionMapFor(localSeat: Seat | 'spectator'): Record<Seat, Position> {
  const anchor: Seat = localSeat !== 'spectator' ? localSeat : 0;
  return {
    0: POSITION_CYCLE[(0 - anchor + 4) % 4]!,
    1: POSITION_CYCLE[(1 - anchor + 4) % 4]!,
    2: POSITION_CYCLE[(2 - anchor + 4) % 4]!,
    3: POSITION_CYCLE[(3 - anchor + 4) % 4]!,
  };
}

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s}s`;
  return `${m}m ${s}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function StorageBar({
  count,
  bytes,
  onClearAll,
}: {
  count: number;
  bytes: number;
  onClearAll: () => void;
}) {
  return (
    <View
      testID="replay-storage-bar"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingHorizontal: 4,
        paddingTop: 4,
        paddingBottom: 2,
      }}
    >
      <Text style={[TYPE.small, { color: MENU.text3 }]}>
        {count} saved · {formatBytes(bytes)} used
      </Text>
      <GlassButton
        size="sm"
        onPress={onClearAll}
        accessibilityLabel="Clear all replays"
        icon={<TrashIcon size={13} color={MENU.text2} />}
      >
        Clear all
      </GlassButton>
    </View>
  );
}

function FilterBar({
  filter,
  onFilterChange,
  query,
  onQueryChange,
}: {
  filter: ReplayFilter;
  onFilterChange: (f: ReplayFilter) => void;
  query: string;
  onQueryChange: (q: string) => void;
}) {
  return (
    <View
      testID="replay-filter-bar"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        paddingTop: 8,
        paddingBottom: 4,
      }}
    >
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Filter replays"
        style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}
      >
        {REPLAY_FILTERS.map((opt) => {
          const active = opt.id === filter;
          return (
            <Pressable
              key={opt.id}
              onPress={() => onFilterChange(opt.id)}
              accessibilityRole="radio"
              accessibilityLabel={`Filter replays: ${opt.label}`}
              accessibilityState={{ selected: active, checked: active }}
              aria-checked={active}
              style={({ pressed }) => ({
                paddingHorizontal: 11,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: active ? MENU.goldEdge : MENU.hairline,
                backgroundColor: active
                  ? MENU.goldTint
                  : pressed
                    ? 'rgba(255,255,255,0.08)'
                    : MENU.fill,
              })}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: active ? '800' : '600',
                  color: active ? MENU.goldHi : MENU.text2,
                }}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        value={query}
        onChangeText={onQueryChange}
        placeholder="Search player or room…"
        placeholderTextColor={MENU.text3}
        accessibilityLabel="Search replays"
        testID="replay-search-input"
        style={{
          flex: 1,
          minWidth: 160,
          paddingHorizontal: 12,
          paddingVertical: 7,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: MENU.hairline,
          backgroundColor: MENU.fill,
          color: MENU.text,
          fontSize: 12,
          fontWeight: '600',
        }}
      />
    </View>
  );
}

function CommunityControls({
  query,
  onQueryChange,
  sort,
  onSortChange,
  mode,
  onModeChange,
  minFaan,
  onMinFaanChange,
  recentLabel,
  viewsLabel,
  faanSortLabel,
  placeholder,
  modeLabels,
  faanLabels,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  sort: SharedReplaySort;
  onSortChange: (s: SharedReplaySort) => void;
  mode: 'all' | SharedReplayMode;
  onModeChange: (m: 'all' | SharedReplayMode) => void;
  minFaan: 0 | 3 | 6;
  onMinFaanChange: (f: 0 | 3 | 6) => void;
  recentLabel: string;
  viewsLabel: string;
  faanSortLabel: string;
  placeholder: string;
  modeLabels: Record<'all' | SharedReplayMode, string>;
  faanLabels: Record<0 | 3 | 6, string>;
}) {
  return (
    <View testID="community-replay-controls" style={{ gap: 8, paddingVertical: 4 }}>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Sort shared replays"
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
        >
          {(
            [
              { value: 'recent' as const, label: recentLabel },
              { value: 'views' as const, label: viewsLabel },
              { value: 'faan' as const, label: faanSortLabel },
            ] as const
          ).map((opt) => {
            const active = sort === opt.value;
            return (
              <Pressable
                key={opt.value}
                testID={`community-sort-${opt.value}`}
                onPress={() => onSortChange(opt.value)}
                accessibilityRole="radio"
                accessibilityState={{ selected: active, checked: active }}
                aria-checked={active}
                style={({ pressed }) => ({
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? MENU.goldEdge : MENU.hairline,
                  backgroundColor: active
                    ? MENU.goldTint
                    : pressed
                      ? 'rgba(255,255,255,0.08)'
                      : MENU.fill,
                })}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: active ? '800' : '600',
                    color: active ? MENU.goldHi : MENU.text2,
                  }}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          value={query}
          onChangeText={onQueryChange}
          placeholder={placeholder}
          placeholderTextColor={MENU.text3}
          accessibilityLabel={placeholder}
          testID="community-search-input"
          style={{
            flex: 1,
            minWidth: 160,
            paddingHorizontal: 12,
            paddingVertical: 7,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: MENU.hairline,
            backgroundColor: MENU.fill,
            color: MENU.text,
            fontSize: 12,
            fontWeight: '600',
          }}
        />
      </View>

      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Filter shared replays by mode"
          style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}
        >
          {(['all', 'online', 'solo', 'lan'] as const).map((opt) => {
            const active = mode === opt;
            return (
              <Pressable
                key={opt}
                testID={`community-mode-${opt}`}
                onPress={() => onModeChange(opt)}
                accessibilityRole="radio"
                accessibilityState={{ selected: active, checked: active }}
                aria-checked={active}
                style={({ pressed }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? MENU.goldEdge : MENU.hairline,
                  backgroundColor: active
                    ? MENU.goldTint
                    : pressed
                      ? 'rgba(255,255,255,0.08)'
                      : MENU.fill,
                })}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: active ? '800' : '600',
                    color: active ? MENU.goldHi : MENU.text2,
                  }}
                >
                  {modeLabels[opt]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Filter shared replays by minimum faan"
          style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}
        >
          {([0, 3, 6] as const).map((opt) => {
            const active = minFaan === opt;
            return (
              <Pressable
                key={opt}
                testID={`community-minfaan-${opt}`}
                onPress={() => onMinFaanChange(opt)}
                accessibilityRole="radio"
                accessibilityState={{ selected: active, checked: active }}
                aria-checked={active}
                style={({ pressed }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? MENU.goldEdge : MENU.hairline,
                  backgroundColor: active
                    ? MENU.goldTint
                    : pressed
                      ? 'rgba(255,255,255,0.08)'
                      : MENU.fill,
                })}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: active ? '800' : '600',
                    color: active ? MENU.goldHi : MENU.text2,
                  }}
                >
                  {faanLabels[opt]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
