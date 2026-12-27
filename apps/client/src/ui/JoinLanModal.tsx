import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../i18n';
import {
  addListener,
  isLanServerAvailable,
  startDiscovery as lanStartDiscovery,
  stopDiscovery as lanStopDiscovery,
} from '../native/lan-server';
import { Modal } from './Modal';
import { sheetPlacementFor } from './match/sheetLayout';
import { GlassButton, GoldButton, MenuTextField } from './menu/MenuButtons';
import { HOVER_TRANSITION, MENU, TYPE } from './menu/theme';

interface JoinLanModalProps {
  open: boolean;
  onClose: () => void;
  onJoin: (hostUrl: string, matchCode: string) => void;
  /** Optional default — pre-fills the host URL when the page is being
   *  served from a LAN origin (web only). On native Expo the lobby
   *  doesn't have a window.location to detect, so this stays empty. */
  defaultUrl?: string;
}

interface DiscoveredHost {
  name: string;
  url: string; // Stored as `http://<host>:<port>` to match the URL field.
}

/**
 * Guest-side modal for joining a LAN match. Two MenuTextFields (URL + match
 * code) sit inside a flex-shrinking ScrollView above a pinned Cancel / Join
 * footer so short landscape and soft-keyboard viewports never clip actions.
 * URL resets to `defaultUrl` whenever the modal opens so a stale value from
 * a previous attempt doesn't stick.
 *
 * On native builds where `LanServer` is autolinked (Android since #97),
 * the modal also subscribes to `LanServer.startDiscovery()` while open
 * and shows a tap-to-pick list of nearby hosts (`_modernmahjong._tcp.`
 * mDNS announcements). Selecting a host populates the URL field —
 * the user still types the match code separately to confirm intent.
 *
 * Web / Expo Go fall through `isLanServerAvailable()`: the discovery
 * list is hidden and the user pastes the URL by hand, same as before.
 */
export function JoinLanModal({ open, onClose, onJoin, defaultUrl = '' }: JoinLanModalProps) {
  const { t } = useI18n();
  const { width, height } = useWindowDimensions();
  const placement = sheetPlacementFor(width, height);
  const shortViewport = height < 460;

  const [url, setUrl] = useState(defaultUrl);
  const [code, setCode] = useState('');
  const sideBySide = shortViewport && width >= 440;
  const canJoin = !!url.trim() && code.length === 5;
  const join = () => {
    if (canJoin) onJoin(url.trim(), code);
  };
  const [hosts, setHosts] = useState<DiscoveredHost[]>([]);
  const [available] = useState(() => isLanServerAvailable());
  // Refs to keep the host map stable across renders without
  // re-subscribing every effect run.
  const hostsRef = useRef<Map<string, DiscoveredHost>>(new Map());

  useEffect(() => {
    if (open) {
      setUrl(defaultUrl);
      setCode('');
      hostsRef.current.clear();
      setHosts([]);
    }
  }, [open, defaultUrl]);

  // Discovery lifecycle: subscribe + start while open; tear down on
  // close. The native module silently no-ops on web / Expo Go.
  useEffect(() => {
    if (!open || !available) return;
    const foundSub = addListener('hostFound', ({ name, host, port }) => {
      hostsRef.current.set(name, { name, url: `http://${host}:${port}` });
      setHosts(Array.from(hostsRef.current.values()));
    });
    const lostSub = addListener('hostLost', ({ name }) => {
      hostsRef.current.delete(name);
      setHosts(Array.from(hostsRef.current.values()));
    });
    // mDNS start can fail (no Wi-Fi multicast permission, mDNS daemon
    // not running). The modal degrades to manual URL entry in that
    // case — log so the regression is visible during dev, but don't
    // surface the failure to the user beyond the absent host list.
    lanStartDiscovery().catch((err) => console.warn('JoinLanModal: lanStartDiscovery failed', err));
    return () => {
      foundSub.remove();
      lostSub.remove();
      // Idempotent cleanup; native side no-ops if discovery never
      // actually started (e.g. `lanStartDiscovery` rejected above).
      lanStopDiscovery().catch(() => undefined);
    };
  }, [open, available]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t.joinLanMatch}
      placement={placement}
      maxWidth={440}
      variant="glass"
    >
      <View style={{ flexShrink: 1, minHeight: 0 }}>
        <ScrollView
          style={{ flexShrink: 1, minHeight: 0 }}
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: shortViewport ? 14 : 18,
            gap: shortViewport ? 10 : 14,
          }}
        >
          <Text style={[TYPE.body, { fontSize: 13, lineHeight: 19, color: MENU.text2 }]}>
            {available ? t.joinLanPick : t.joinLanPaste}
          </Text>

          {available ? (
            <DiscoveryList
              hosts={hosts}
              onPick={(picked) => setUrl(picked.url)}
              currentUrl={url.trim()}
            />
          ) : null}

          <View
            style={{ flexDirection: sideBySide ? 'row' : 'column', gap: shortViewport ? 10 : 14 }}
          >
            <View style={sideBySide ? { flex: 2 } : undefined}>
              <MenuTextField
                label={t.hostUrl}
                value={url}
                onChangeText={setUrl}
                placeholder="http://192.168.1.42:7777"
                compact={shortViewport}
              />
            </View>
            <View style={sideBySide ? { flex: 1 } : undefined}>
              <MenuTextField
                label={t.matchCode}
                onSubmitEditing={join}
                value={code}
                onChangeText={(v) => setCode(v.toUpperCase())}
                placeholder="ABCDE"
                mono
                maxLength={5}
                autoCapitalize="characters"
                compact={shortViewport}
              />
            </View>
          </View>
        </ScrollView>

        <View
          style={{
            flexShrink: 0,
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
            justifyContent: 'flex-end',
            paddingHorizontal: shortViewport ? 14 : 18,
            paddingVertical: shortViewport ? 10 : 12,
            borderTopWidth: 1,
            borderTopColor: MENU.hairlineSoft,
            backgroundColor: 'rgba(11,21,18,0.42)',
          }}
        >
          <GlassButton
            size={shortViewport ? 'sm' : 'md'}
            onPress={onClose}
            style={{ minHeight: 44 }}
          >
            {t.cancel}
          </GlassButton>
          <GoldButton
            size={shortViewport ? 'sm' : 'md'}
            onPress={join}
            disabled={!canJoin}
            style={{ minHeight: 44 }}
          >
            {t.joinMatch}
          </GoldButton>
        </View>
      </View>
    </Modal>
  );
}

interface DiscoveryListProps {
  hosts: DiscoveredHost[];
  onPick: (host: DiscoveredHost) => void;
  currentUrl: string;
}

function DiscoveryList({ hosts, onPick, currentUrl }: DiscoveryListProps) {
  const { t } = useI18n();
  if (hosts.length === 0) {
    return (
      <View
        style={{
          padding: 12,
          borderRadius: 12,
          borderColor: MENU.hairline,
          borderWidth: 1,
          backgroundColor: MENU.fill,
          gap: 4,
        }}
      >
        <Text style={TYPE.label}>{t.nearbyHosts}</Text>
        <Text style={[TYPE.small, { color: MENU.text2 }]}>{t.scanningHosts}</Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <Text style={TYPE.label}>{t.nearbyHosts}</Text>
      {hosts.map((h) => {
        const selected = currentUrl === h.url;
        return (
          <Pressable
            key={h.name}
            onPress={() => onPick(h)}
            accessibilityRole="button"
            accessibilityLabel={t.pickHost(h.name)}
            accessibilityState={{ selected }}
            aria-pressed={selected}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              minHeight: 44,
              paddingVertical: 10,
              paddingHorizontal: 12,
              borderRadius: 12,
              backgroundColor: selected
                ? MENU.goldTint
                : pressed
                  ? MENU.fillHi
                  : 'rgba(20,46,37,0.68)',
              borderColor: selected ? MENU.goldEdge : MENU.hairline,
              borderWidth: 1,
              ...HOVER_TRANSITION,
            })}
          >
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: MENU.success,
              }}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={[TYPE.sans, { fontSize: 13, fontWeight: '700', color: MENU.text }]}
                numberOfLines={1}
              >
                {h.name}
              </Text>
              <Text style={[TYPE.small, { color: MENU.text2 }]} numberOfLines={1}>
                {h.url}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
