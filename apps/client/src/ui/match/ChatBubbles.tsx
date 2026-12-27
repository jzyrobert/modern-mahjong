import type { Seat } from '@mahjong/game-logic';
import { useEffect, useRef } from 'react';
import {
  Platform,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { type ChatEntry, useGame } from '../../state/game';
import { MENU } from '../menu/palette';
import { DISMISS_MS } from '../timing';
import type { Position } from './seatColor';

interface ChatBubblesProps {
  seatToPosition: Record<Seat, Position>;
}

const ANCHOR: Record<Position, ViewStyle> = {
  bottom: { left: 24, right: 24, bottom: 120, alignItems: 'center' },
  right: { right: 24, top: '50%' as const, transform: [{ translateY: -16 }] },
  top: { left: 24, right: 24, top: 120, alignItems: 'center' },
  left: { left: 24, top: '50%' as const, transform: [{ translateY: -16 }] },
};

const WEB_WRAP: TextStyle | null =
  Platform.OS === 'web'
    ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as unknown as TextStyle)
    : null;

/**
 * Floating emote bubbles. Renders as a plain `<View>` — `react-native-
 * reanimated` was stripped in the Expo Router migration so the bubble
 * appears instantly and disappears after `DISMISS_MS`. The
 * scheduling logic owns the timeline; if entry/exit animation is
 * wanted later, swap the inner `<View>` for an `Animated.View` driven
 * by core RN `Animated` (no reanimated dependency).
 */
export function ChatBubbles({ seatToPosition }: ChatBubblesProps) {
  const chats = useGame((s) => s.chats);
  const dismissChat = useGame((s) => s.dismissChat);
  const { width } = useWindowDimensions();
  const maxBubbleWidth = Math.max(120, Math.min(280, width - 48));

  const scheduledTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const scheduledEntries = useRef(new Map<number, ChatEntry>());

  // Clear all pending timers on unmount so timers from a left match never fire later.
  useEffect(() => {
    const timers = scheduledTimers.current;
    const entries = scheduledEntries.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      entries.clear();
    };
  }, []);

  useEffect(() => {
    const timers = scheduledTimers.current;
    const entries = scheduledEntries.current;
    if (chats.length === 0) {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      entries.clear();
      return;
    }
    const activeBySeq = new Map<number, ChatEntry>();
    for (const c of chats) activeBySeq.set(c.seq, c);
    for (const [seq, timer] of timers) {
      const current = activeBySeq.get(seq);
      if (!current || entries.get(seq) !== current) {
        clearTimeout(timer);
        timers.delete(seq);
        entries.delete(seq);
      }
    }
    // Always measure DISMISS_MS from client arrival to avoid server/client clock skew.
    for (const c of chats) {
      if (timers.has(c.seq)) continue;
      entries.set(c.seq, c);
      const timer = setTimeout(() => {
        timers.delete(c.seq);
        entries.delete(c.seq);
        dismissChat(c.seq);
      }, DISMISS_MS);
      timers.set(c.seq, timer);
    }
  }, [chats, dismissChat]);

  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        zIndex: 80,
        pointerEvents: 'none',
      }}
    >
      {chats.map((c) => {
        const position = c.from === 'spectator' ? 'top' : seatToPosition[c.from];
        const anchor = ANCHOR[position];
        return (
          <View
            key={c.seq}
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
              },
              anchor,
            ]}
          >
            <View
              testID={`chat-bubble-${c.seq}`}
              style={{
                maxWidth: maxBubbleWidth,
                backgroundColor: MENU.glassSolid,
                borderColor: MENU.goldEdge,
                borderWidth: 1,
                borderRadius: 14,
                paddingVertical: 6,
                paddingHorizontal: 12,
                boxShadow: MENU.shadowSoft,
              }}
            >
              <Text
                style={[
                  { fontSize: 22, lineHeight: 24, flexShrink: 1, color: MENU.text },
                  WEB_WRAP,
                ]}
              >
                {c.text}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
