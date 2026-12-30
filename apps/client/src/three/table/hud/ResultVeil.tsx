import type { Action, Seat } from '@mahjong/game-logic';
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useGame } from '../../../state/game';
import { useTutorial } from '../../../state/tutorial';
import { compactResultTileWidth, desktopResultTileWidth } from '../../../ui/handFit';
import { GLASS, glassStyle } from '../../../ui/match/tableGlass';
import { useSheetThumbSide } from '../../../ui/match/useSheetThumbSide';
import { MENU } from '../../../ui/menu/palette';
import { ResultPanel, THUMB_ACTIONS_H } from '../../../ui/ResultPanel';
import { TutorialTarget } from '../../../ui/tutorial/TargetRegistry';
import { resultPanelPinsTop, type ViewportClass } from '../cameraPresets';

interface ResultVeilProps {
  onAction: (a: Action) => void;
  seat: Seat;
  isHost: boolean;
  onLeave: () => void;
  vpClass: ViewportClass;
}

/**
 * Between-hand summary: dim + blur veil over the (revealed) table and
 * a glass card hosting the existing `ResultPanel` logic in its glass
 * theme.
 *
 * Placement is deliberate about the tutorial coach-mark: the scoring
 * lessons anchor their caption to `result-panel`, and the overlay
 * docks the caption at whichever screen edge has more room. Portrait
 * pins the card to the bottom so the caption lands in the clear band
 * above it — unless that band is too short for a card
 * (`resultPanelPinsTop`), when the card pins to the *top* instead and
 * the caption docks below the spotlit score header + winning hand,
 * over the dimmed rules / buttons; landscape pins it to the left so
 * the caption side-docks on the right; desktop centres it (the caption
 * top-docks with only a few px of overlap). One-handed play, which has no
 * lesson, pins it to the bottom.
 */
export function ResultVeil({ onAction, seat, isHost, onLeave, vpClass }: ResultVeilProps) {
  const portrait = vpClass === 'phone-portrait';
  const inLesson = useTutorial((s) => s.active !== null);
  const sheetSide = useSheetThumbSide(true);
  const insets = useSafeAreaInsets();
  const thumbSide = portrait && !inLesson ? sheetSide : null;
  const win = useGame((s) => s.state?.lastResult?.kind === 'win');
  const landscape = vpClass === 'phone-landscape';
  const compact = vpClass !== 'desktop';
  const { width, height } = useWindowDimensions();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [panelH, setPanelH] = useState<number | null>(null);
  const [panelW, setPanelW] = useState<number | null>(null);
  // Measure the card before paint (web): the pin decision needs its
  // height, and a card that first painted at the bottom and then jumped
  // to the top would flash.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.height > 0) setPanelH(r.height);
      if (r.width > 0) setPanelW(r.width);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const pinTop = portrait && resultPanelPinsTop(width, height, panelH);
  const lessonAlign = pinTop ? 'flex-start' : 'flex-end';
  const veil: CSSProperties = {
    position: 'absolute',
    inset: 0,
    zIndex: 20,
    background: 'rgba(6,10,8,0.46)',
    backdropFilter: 'blur(3px)',
    WebkitBackdropFilter: 'blur(3px)',
    display: 'flex',
    alignItems: portrait && inLesson ? lessonAlign : thumbSide ? 'flex-end' : 'center',
    justifyContent: landscape && inLesson ? 'flex-start' : 'center',
    padding: thumbSide ? `12px 12px ${12 + insets.bottom}px` : compact ? 12 : 24,
    pointerEvents: 'auto',
    boxSizing: 'border-box',
  };
  const card: CSSProperties = landscape
    ? { width: inLesson ? 'min(480px, 58%)' : 'min(480px, 100%)', maxHeight: '100%' }
    : portrait
      ? { width: '100%', maxWidth: 560, maxHeight: inLesson ? '86%' : '100%' }
      : { width: '60%', minWidth: 480, maxWidth: 720, maxHeight: '100%' };
  return (
    <div className="mj-hud-fade" style={veil}>
      <div
        ref={cardRef}
        data-testid="result-veil-card"
        data-pin={pinTop ? 'top' : 'bottom'}
        style={glassStyle({
          ...card,
          overflowY: 'auto',
          // Keeps a focused button clear of the actions.
          ...(thumbSide ? { scrollPaddingBottom: THUMB_ACTIONS_H } : null),
          padding: thumbSide ? '6px 6px 0' : compact ? 6 : 12,
          borderRadius: 20,
          background: MENU.glassSolid,
          border: win ? '1px solid rgba(216,168,90,0.6)' : '1px solid rgba(216,168,90,0.35)',
          boxShadow: win
            ? '0 0 0 3px rgba(216,168,90,0.12), 0 0 48px rgba(216,168,90,0.22), 0 12px 40px rgba(0,0,0,0.35)'
            : GLASS.shadow,
          position: 'relative',
        })}
      >
        <TutorialTarget id="result-panel">
          <ResultPanel
            onAction={onAction}
            mySeat={seat}
            isHost={isHost}
            onLeave={onLeave}
            card={false}
            thumbSide={thumbSide}
            compact={compact}
            handTileWidth={
              compact
                ? compactResultTileWidth((panelW ?? Math.min(width - 24, 560)) - 2 * (6 + 10 + 1))
                : desktopResultTileWidth((panelW ?? 480) - 2 * (12 + 14 + 1))
            }
          />
        </TutorialTarget>
      </div>
    </div>
  );
}
