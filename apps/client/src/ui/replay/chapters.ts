import { useMemo } from 'react';
import { useI18n } from '../../i18n';
import type { ReplayMessages } from '../../i18n/replay';
import { usePlayback } from '../../replay/playback';
import type { ReplayBookmark } from '../../replay/types';
import { useTableMarks } from '../tableMarks';

// ─── Chapter strip ──────────────────────────────────────────────────

export interface ReplayChapter {
  /** 0..1 range start, used to flex the chapter cell width. */
  from: number;
  /** 0..1 range end. */
  to: number;
  /** Bookmark seq the chapter begins at — what the strip tap seeks to. */
  seq: number;
  /** Hand number (1-based). */
  index: number;
  /** Round-wind glyph for the chapter, taken from its starting frame's prevailing wind. */
  wind: string;
  /** Two-line label content. */
  label: string;
  /** "Robert won · 5 faan" / "Drawn game" / "IN PROGRESS" / "Pending". */
  result: string;
  /** Cursor sits inside this chapter's range. */
  current: boolean;
  /** Chapter starts after the cursor (not yet reached). */
  pending: boolean;
}

export function useChapters(): readonly ReplayChapter[] {
  const playback = usePlayback();
  const { r } = useI18n();
  const { wind: windMarks } = useTableMarks();
  return useMemo(() => {
    const fallbackWind = windMarks[playback.state.prevailingWind];
    const windForSeq = (visibleSeq: number): string => {
      const rawIdx = playback.visibleSeqs[visibleSeq];
      const wind =
        rawIdx !== undefined ? playback.rawFrames[rawIdx]?.state.prevailingWind : undefined;
      return wind ? windMarks[wind] : fallbackWind;
    };
    return deriveChapters(playback.bookmarks, playback.totalFrames, playback.cursor, {
      windGlyph: fallbackWind,
      windForSeq,
      r,
    });
  }, [
    playback.bookmarks,
    playback.totalFrames,
    playback.cursor,
    playback.state.prevailingWind,
    playback.visibleSeqs,
    playback.rawFrames,
    r,
    windMarks,
  ]);
}

/** 1-based number of the hand the current frame belongs to. */
export function useHandNumber(): number {
  const { bookmarks, cursor } = usePlayback();
  return useMemo(
    () => Math.max(1, bookmarks.filter((b) => b.kind === 'hand-start' && b.seq <= cursor).length),
    [bookmarks, cursor],
  );
}

export function deriveChapters(
  bookmarks: readonly ReplayBookmark[],
  totalFrames: number,
  cursor: number,
  {
    windGlyph,
    windForSeq,
    r,
  }: {
    windGlyph: string;
    windForSeq?: (seq: number) => string;
    r: ReplayMessages;
  },
): ReplayChapter[] {
  if (totalFrames <= 0) return [];
  const starts = bookmarks.filter((b) => b.kind === 'hand-start');
  // Synthesise a hand-1 boundary at seq 0 only if the recorder never
  // emitted one — e.g. a record that started mid-hand. Otherwise trust
  // the real bookmarks even if the first sits a frame or two in.
  if (starts.length === 0) {
    starts.push({
      seq: 0,
      kind: 'hand-start',
      label: '',
    });
  }
  const last = Math.max(1, totalFrames - 1);
  return starts.map((b, i) => {
    const next = starts[i + 1];
    const startSeq = b.seq;
    // The visible-seq remap can snap a `won` / `draw` bookmark forward
    // onto the next hand's start frame. Look one frame past the
    // chapter's nominal end so a collapsed end-bookmark still finds
    // the right chapter.
    const endSeq = next ? next.seq - 1 : totalFrames - 1;
    const lookupEndSeq = next ? next.seq : totalFrames - 1;
    const from = startSeq / last;
    const to = (endSeq + 1) / last;
    const ended = findEndBookmark(bookmarks, startSeq, lookupEndSeq);
    const current = cursor >= startSeq && cursor <= endSeq;
    const pending = cursor < startSeq;
    return {
      from: Math.min(1, Math.max(0, from)),
      to: Math.min(1, Math.max(from, to)),
      seq: startSeq,
      index: i + 1,
      wind: windForSeq ? windForSeq(startSeq) : windGlyph,
      label: r.hand(i + 1).toUpperCase(),
      result: chapterResult(ended, current, pending, cursor, r),
      current,
      pending,
    };
  });
}

function findEndBookmark(
  bookmarks: readonly ReplayBookmark[],
  startSeq: number,
  endSeq: number,
): ReplayBookmark | null {
  for (const b of bookmarks) {
    if (b.seq < startSeq) continue;
    if (b.seq > endSeq) break;
    if (b.kind === 'win' || b.kind === 'robbed-gang' || b.kind === 'draw') return b;
  }
  return null;
}

function chapterResult(
  ended: ReplayBookmark | null,
  current: boolean,
  pending: boolean,
  cursor: number,
  r: ReplayMessages,
): string {
  if (pending) return r.pending;
  if (ended && cursor >= ended.seq) {
    if (ended.kind === 'draw') return r.drawnGame;
    // Bookmark labels are pre-rendered as "<Name> wins N faan" or the
    // robbed-gang phrasing — keep them as-is for the chapter strip.
    return ended.label;
  }
  if (current) return r.inProgress;
  // Chapter is in the past but the visible-seq remap snapped its
  // win/draw bookmark onto the next chapter's start frame, so we
  // couldn't find it inside this chapter's range. Show a neutral
  // dash rather than the misleading "Pending" label.
  return '—';
}

/**
 * Compact chapter-card result: "Mei Ling wins 1 faan (self-draw)" →
 * "Mei Ling wins · 1 faan" so a narrow card carries the name and the
 * faan without ellipsising the faan away. Other results pass through.
 */
export function shortChapterResult(result: string): string {
  return result
    .replace(/ \(self-draw\)$|（自摸）$/, '')
    .replace(/( wins|食糊|和牌) (\d+ (?:faan|番))$/, '$1 · $2');
}

/**
 * Split a win result into the run that may ellipsise ("Mei Ling wins ·"
 * / "Robert wins") and the faan that must not ("0 faan"), with the
 * separating space kept on the faan side. `null` for any other result.
 */
export function splitChapterResult(result: string): { head: string; faan: string } | null {
  const m = /^(.*(?:\bwins|食糊|和牌)(?: ·)?) (\d+ (?:faan|番)(?: \(self-draw\)|（自摸）)?)$/.exec(
    result,
  );
  return m ? { head: m[1] ?? '', faan: ` ${m[2] ?? ''}` } : null;
}
