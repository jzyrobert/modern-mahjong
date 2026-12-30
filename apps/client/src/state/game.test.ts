import type {
  Event as EngineEvent,
  GameState,
  OpeningRolls,
  RuleConfig,
  Seat,
  Tile,
} from '@mahjong/game-logic';
import { DEFAULT_RULES, emptyState, tileId } from '@mahjong/game-logic';
import type { MatchSummary } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defaultTerminologyForLocale,
  isActiveMatchState,
  type LobbyState,
  loadSettings,
  nameForSeat,
  seatLabel,
  useGame,
} from './game';

// Re-derivation of LOG_CAPACITY from the module under test — kept
// here so the tests double-check the value rather than coupling to a
// private export. If the constant changes in `./game.ts`, an explicit
// expectation here (`expect(LOG_CAPACITY).toBe(...)`-style) would
// catch it; the size-trim test below depends on the number directly.
const LOG_CAPACITY = 12;

// Tiles + events tagged as their concrete `EngineEvent` shape so the
// store's discriminated-union narrowing in `appendEvents` exercises
// the real paths rather than a `Event[]` cast.
const TILE_1M: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
const TILE_2M: Tile = { kind: 'suit', suit: 'man', rank: 2, copy: 0 };
const TILE_3M: Tile = { kind: 'suit', suit: 'man', rank: 3, copy: 0 };

function drewEvent(seat: 0 | 1 | 2 | 3, tile: Tile = TILE_1M): EngineEvent {
  return { t: 'drew', seat, tile };
}

function discardedEvent(seat: 0 | 1 | 2 | 3, tile: Tile = TILE_1M): EngineEvent {
  return { t: 'discarded', seat, tile };
}

const HAND_STARTED: EngineEvent = { t: 'handStarted', seed: 42 };

const OPENED_ROLLS: OpeningRolls = {
  dice: { 0: [3, 4] },
  breakPosition: 7,
  fullRoll: false,
};

// `opened` is a benign non-state-touching event we use to drive the
// log-capacity trim without touching drawnTileId / manualOrder.
const OPENED_EVENT: EngineEvent = { t: 'opened', rolls: OPENED_ROLLS };

beforeEach(() => {
  // Reset only the slices `appendEvents` reads / writes. Partial set
  // — don't pass `replace: true`, that would strip the action methods
  // off the store. (Same pattern as `replay/recorder.test.ts`.)
  useGame.setState({
    log: [],
    drawnTileId: null,
    manualOrder: [],
    you: null,
  });
});

describe('nameForSeat', () => {
  it('names a seat nobody sits in with the label of the language', () => {
    const label = (seat: number) => `座位 ${seat}`;
    const lobby = { players: [{ seat: 1, displayName: 'Amy' }] } as unknown as LobbyState;
    expect([1, 2].map((seat) => nameForSeat(lobby, seat as Seat, label))).toEqual([
      'Amy',
      '座位 2',
    ]);
    expect(nameForSeat(null, 3, label)).toBe('座位 3');
  });
});

describe('useGame.appendEvents', () => {
  it('is a no-op for an empty events array', () => {
    const before = useGame.getState();
    useGame.getState().appendEvents([]);
    const after = useGame.getState();
    expect(after.log).toBe(before.log);
    expect(after.drawnTileId).toBe(before.drawnTileId);
    expect(after.manualOrder).toBe(before.manualOrder);
  });

  it('numbers events from seq 0 when the log is empty', () => {
    useGame.getState().appendEvents([OPENED_EVENT, drewEvent(0)]);
    const log = useGame.getState().log;
    expect(log.map((e) => e.seq)).toEqual([0, 1]);
  });

  it('continues seq numbering after prior events', () => {
    useGame.getState().appendEvents([OPENED_EVENT]);
    useGame.getState().appendEvents([drewEvent(0), discardedEvent(0)]);
    const log = useGame.getState().log;
    expect(log.map((e) => e.seq)).toEqual([0, 1, 2]);
  });

  it('trims the log to LOG_CAPACITY entries (oldest dropped, seq preserved)', () => {
    // Push 1.5× capacity so the trim runs and the kept slice is the
    // newest LOG_CAPACITY entries.
    const total = LOG_CAPACITY + 6;
    const events: EngineEvent[] = Array.from({ length: total }, () => OPENED_EVENT);
    useGame.getState().appendEvents(events);
    const log = useGame.getState().log;
    expect(log).toHaveLength(LOG_CAPACITY);
    // Oldest 6 should have been dropped; the kept window starts at
    // seq=6 (events emitted from 0..total-1, trimmed to the last 12).
    expect(log[0]!.seq).toBe(total - LOG_CAPACITY);
    expect(log[log.length - 1]!.seq).toBe(total - 1);
  });

  it('on the local seat `drew`, sets drawnTileId and appends to manualOrder', () => {
    useGame.setState({ you: 0 });
    useGame.getState().appendEvents([drewEvent(0, TILE_2M)]);
    const after = useGame.getState();
    expect(after.drawnTileId).toBe(tileId(TILE_2M));
    expect(after.manualOrder).toEqual([tileId(TILE_2M)]);
  });

  it('ignores `drew` events for other seats', () => {
    useGame.setState({ you: 0, manualOrder: [tileId(TILE_3M)] });
    useGame.getState().appendEvents([drewEvent(2, TILE_2M)]);
    const after = useGame.getState();
    expect(after.drawnTileId).toBeNull();
    expect(after.manualOrder).toEqual([tileId(TILE_3M)]);
  });

  it('on the local seat `discarded`, clears drawnTileId and removes from manualOrder', () => {
    useGame.setState({
      you: 0,
      drawnTileId: tileId(TILE_2M),
      manualOrder: [tileId(TILE_3M), tileId(TILE_2M)],
    });
    useGame.getState().appendEvents([discardedEvent(0, TILE_2M)]);
    const after = useGame.getState();
    expect(after.drawnTileId).toBeNull();
    expect(after.manualOrder).toEqual([tileId(TILE_3M)]);
  });

  it('ignores `discarded` events for other seats', () => {
    useGame.setState({
      you: 0,
      drawnTileId: tileId(TILE_2M),
      manualOrder: [tileId(TILE_2M)],
    });
    useGame.getState().appendEvents([discardedEvent(2, TILE_2M)]);
    const after = useGame.getState();
    expect(after.drawnTileId).toBe(tileId(TILE_2M));
    expect(after.manualOrder).toEqual([tileId(TILE_2M)]);
  });

  it('on `handStarted`, resets drawnTileId + manualOrder', () => {
    useGame.setState({
      you: 0,
      drawnTileId: tileId(TILE_2M),
      manualOrder: [tileId(TILE_2M), tileId(TILE_3M)],
    });
    useGame.getState().appendEvents([HAND_STARTED]);
    const after = useGame.getState();
    expect(after.drawnTileId).toBeNull();
    expect(after.manualOrder).toEqual([]);
  });

  it('leaves drawnTileId / manualOrder alone when `you` is null (lobby / pre-join)', () => {
    useGame.setState({
      you: null,
      drawnTileId: tileId(TILE_2M),
      manualOrder: [tileId(TILE_2M)],
    });
    useGame.getState().appendEvents([drewEvent(0, TILE_3M), discardedEvent(0, TILE_2M)]);
    const after = useGame.getState();
    expect(after.drawnTileId).toBe(tileId(TILE_2M));
    expect(after.manualOrder).toEqual([tileId(TILE_2M)]);
  });

  it("leaves drawnTileId / manualOrder alone when `you === 'spectator'`", () => {
    useGame.setState({
      you: 'spectator',
      drawnTileId: null,
      manualOrder: [],
    });
    useGame.getState().appendEvents([drewEvent(0, TILE_2M)]);
    const after = useGame.getState();
    expect(after.drawnTileId).toBeNull();
    expect(after.manualOrder).toEqual([]);
  });

  it('processes a multi-event batch from the local seat in order (drew → discard → drew)', () => {
    useGame.setState({ you: 0 });
    useGame
      .getState()
      .appendEvents([drewEvent(0, TILE_1M), discardedEvent(0, TILE_1M), drewEvent(0, TILE_2M)]);
    const after = useGame.getState();
    // Final draw wins for both fields.
    expect(after.drawnTileId).toBe(tileId(TILE_2M));
    expect(after.manualOrder).toEqual([tileId(TILE_2M)]);
  });

  it('avoids duplicate manualOrder entries when the same face is re-drawn', () => {
    useGame.setState({ you: 0, manualOrder: [tileId(TILE_2M)] });
    // Same face, same copy bit → identical tileId → existing entry
    // stays put rather than being duplicated.
    useGame.getState().appendEvents([drewEvent(0, TILE_2M)]);
    const after = useGame.getState();
    expect(after.manualOrder).toEqual([tileId(TILE_2M)]);
  });
});

describe('useGame.flashDrawAnimation', () => {
  beforeEach(() => {
    // Reset the seq counter and any in-flight draw animation so each
    // test starts from a known baseline. Don't pass `replace: true` —
    // that would strip the action methods off the store.
    useGame.setState({ drawAnimation: null, drawAnimationLastSeq: 0 });
  });

  it('issues a monotonically increasing seq across clearDrawAnimation', () => {
    // This is the regression guard for the "popup only fires once per
    // overlay mount" bug. Pre-fix, `flashDrawAnimation` computed seq as
    // `(prev.drawAnimation?.seq ?? 0) + 1`, so the cleared-and-reflashed
    // second draw got seq=1 — the same value the previous successful
    // draw left in DrawTileOverlay's `lastSeq` ref. The overlay's
    // dedupe `if (seq === lastSeq.current) return` swallowed every
    // subsequent draw, leaving the hand slot stuck at opacity 0
    // because no animation ever ran to clear `drawAnimation`.
    useGame.getState().flashDrawAnimation(TILE_1M);
    const afterFirst = useGame.getState().drawAnimation;
    expect(afterFirst?.seq).toBe(1);

    useGame.getState().clearDrawAnimation();
    expect(useGame.getState().drawAnimation).toBeNull();
    // The high-water-mark counter persists across clear so the next
    // flash gets seq=2, not seq=1.
    expect(useGame.getState().drawAnimationLastSeq).toBe(1);

    useGame.getState().flashDrawAnimation(TILE_2M);
    const afterSecond = useGame.getState().drawAnimation;
    expect(afterSecond?.seq).toBe(2);
    expect(useGame.getState().drawAnimationLastSeq).toBe(2);

    useGame.getState().clearDrawAnimation();
    useGame.getState().flashDrawAnimation(TILE_3M);
    expect(useGame.getState().drawAnimation?.seq).toBe(3);
  });

  it('still increments when flashed back-to-back without an intervening clear', () => {
    // Gang-replacement chains can fire two `flashDrawAnimation` calls
    // before the first popup completes; the seq must still increase so
    // DrawTileOverlay restarts the timeline cleanly.
    useGame.getState().flashDrawAnimation(TILE_1M);
    expect(useGame.getState().drawAnimation?.seq).toBe(1);
    useGame.getState().flashDrawAnimation(TILE_2M);
    expect(useGame.getState().drawAnimation?.seq).toBe(2);
    expect(useGame.getState().drawAnimation?.tile).toEqual(TILE_2M);
  });

  it('resets drawAnimationLastSeq to 0 on store reset', () => {
    useGame.getState().flashDrawAnimation(TILE_1M);
    useGame.getState().flashDrawAnimation(TILE_2M);
    expect(useGame.getState().drawAnimationLastSeq).toBe(2);
    useGame.getState().reset();
    expect(useGame.getState().drawAnimationLastSeq).toBe(0);
    expect(useGame.getState().drawAnimation).toBeNull();
  });

  it('preserves the slotRect identity guard while the same draw is in flight', () => {
    // Once a HandTile has measured its slot, repeated measurements with
    // the same rect must not produce a new drawAnimation object — that
    // would re-fire the overlay's effect on every layout pass.
    useGame.getState().flashDrawAnimation(TILE_1M);
    const rect = { x: 100, y: 200, width: 36, height: 50 };
    useGame.getState().setDrawAnimationSlotRect(rect);
    const after = useGame.getState().drawAnimation;
    useGame.getState().setDrawAnimationSlotRect({ ...rect });
    expect(useGame.getState().drawAnimation).toBe(after);
  });

  it("starts in phase 'hold' and advances to 'fly' on setDrawAnimationPhase", () => {
    // Phase plumbing the centre-of-felt popup uses to time the
    // hand-row gap. Default must be 'hold' (siblings tight); the
    // overlay flips to 'fly' at FLIP_END (siblings shift to receive
    // the descending tile).
    useGame.getState().flashDrawAnimation(TILE_1M);
    expect(useGame.getState().drawAnimation?.phase).toBe('hold');
    useGame.getState().setDrawAnimationPhase('fly');
    expect(useGame.getState().drawAnimation?.phase).toBe('fly');
  });

  it('setDrawAnimationPhase preserves object identity when the phase is unchanged', () => {
    // Defensive: a redundant setDrawAnimationPhase('hold') call must
    // not produce a fresh drawAnimation object or HandTile and the
    // overlay would both re-render for nothing.
    useGame.getState().flashDrawAnimation(TILE_1M);
    const beforeRedundant = useGame.getState().drawAnimation;
    useGame.getState().setDrawAnimationPhase('hold');
    expect(useGame.getState().drawAnimation).toBe(beforeRedundant);
  });

  it('setDrawAnimationPhase is a no-op when no animation is in flight', () => {
    expect(useGame.getState().drawAnimation).toBeNull();
    useGame.getState().setDrawAnimationPhase('fly');
    expect(useGame.getState().drawAnimation).toBeNull();
  });

  describe('setDrawAnimationSlotRect(null)', () => {
    it('clears slotRect to null while keeping the rest of the animation intact', () => {
      // The null-rect path covers the HandTile unmount/cleanup case
      // (e.g. the drawn tile is filtered out of `Hand` during the
      // hold phase, then `measureInWindow` returns no rect on the
      // re-mount). The animation object must survive so the overlay
      // can keep running.
      useGame.getState().flashDrawAnimation(TILE_1M);
      const rect = { x: 100, y: 200, width: 36, height: 50 };
      useGame.getState().setDrawAnimationSlotRect(rect);
      expect(useGame.getState().drawAnimation?.slotRect).toEqual(rect);

      useGame.getState().setDrawAnimationSlotRect(null);
      const after = useGame.getState().drawAnimation;
      expect(after?.slotRect).toBeNull();
      // The other slice fields (tile, seq, phase) must persist.
      expect(after?.tile).toEqual(TILE_1M);
      expect(after?.phase).toBe('hold');
      expect(after?.seq).toBe(1);
    });

    it('is a no-op when no animation is in flight', () => {
      // Stale `measureInWindow` callbacks can fire after the popup
      // has cleared. The guard ensures they don't resurrect a phantom
      // drawAnimation object with only `slotRect` set.
      expect(useGame.getState().drawAnimation).toBeNull();
      useGame.getState().setDrawAnimationSlotRect({ x: 0, y: 0, width: 1, height: 1 });
      expect(useGame.getState().drawAnimation).toBeNull();
      useGame.getState().setDrawAnimationSlotRect(null);
      expect(useGame.getState().drawAnimation).toBeNull();
    });
  });
});

describe('useGame.setState and the final standings', () => {
  const SUMMARY: MatchSummary = {
    matchLength: 'east',
    totalHands: 4,
    draws: 0,
    windsCompleted: 1,
    standings: [],
  };

  /** The dealer of the last East hand just lost, which ends an East match. */
  function lastEastHand(rules: Partial<RuleConfig> = {}): GameState {
    return {
      ...emptyState({ ...DEFAULT_RULES, matchLength: 'east', ...rules }),
      phase: 'resolved',
      dealer: 3,
      roundStartDealer: 0,
      lastResult: {
        kind: 'win',
        winner: 1,
        from: 3,
        tile: TILE_1M,
        selfDraw: false,
        faan: 3,
        breakdown: [],
      },
    };
  }

  beforeEach(() => {
    useGame.getState().reset();
    useGame.getState().setState(lastEastHand(), 1, SUMMARY);
  });

  it('keeps them while the match stays over', () => {
    useGame.getState().setState(lastEastHand({ faanMin: 1 }));
    expect(useGame.getState().matchSummary).toEqual(SUMMARY);
  });

  it('keeps the same object when the server sends them again, but not for another match', () => {
    const first = useGame.getState().matchSummary;
    useGame.getState().setState(lastEastHand(), 1, structuredClone(SUMMARY));
    expect(useGame.getState().matchSummary).toBe(first);
    useGame.getState().setState({ ...lastEastHand(), seed: 99 }, 1, structuredClone(SUMMARY));
    expect(useGame.getState().matchSummary).not.toBe(first);
  });

  it('drops them when a rematch deals its first hand', () => {
    useGame.getState().setState({ ...emptyState(lastEastHand().rules), phase: 'turn' });
    expect(useGame.getState().matchSummary).toBeNull();
  });

  it('drops them for a player who returns between two hands of the rematch', () => {
    useGame.getState().setState({ ...lastEastHand(), dealer: 0 }, 1);
    expect(useGame.getState().matchSummary).toBeNull();
  });

  it('drops them when the host makes the match longer', () => {
    useGame.getState().setState(lastEastHand({ matchLength: 'full' }));
    expect(useGame.getState().matchSummary).toBeNull();
  });
});

describe('useGame.discardSortMode', () => {
  beforeEach(() => {
    useGame.setState({ discardSortMode: 'order' });
  });

  it("defaults to 'order'", () => {
    // SharedDiscardPool reads this on mount — must default to the
    // chronological view so a fresh match isn't surprising.
    expect(useGame.getState().discardSortMode).toBe('order');
  });

  it("setDiscardSortMode('player') flips the mode and persists across reads", () => {
    useGame.getState().setDiscardSortMode('player');
    expect(useGame.getState().discardSortMode).toBe('player');
  });

  it('preserves object identity when the mode is unchanged', () => {
    // Zustand notifies subscribers whenever set is called; guarding
    // against redundant writes keeps SharedDiscardPool out of the
    // notify path on layouts that re-trigger the toggle's onPress.
    const before = useGame.getState();
    useGame.getState().setDiscardSortMode('order');
    const after = useGame.getState();
    expect(after).toBe(before);
  });

  it('reset() restores the default', () => {
    useGame.getState().setDiscardSortMode('player');
    useGame.getState().reset();
    expect(useGame.getState().discardSortMode).toBe('order');
  });

  it("survives a SharedDiscardPool 'remount' (zustand read returns the persisted value)", () => {
    // Regression: previously sortMode lived in local React useState
    // and reset to 'order' whenever the component remounted (which
    // could happen on an opponent's discard if the felt-area View
    // tree got reflowed). Lifting to zustand means a fresh
    // `useGame((s) => s.discardSortMode)` from a remounted component
    // observes the persisted value, not the default.
    useGame.getState().setDiscardSortMode('player');
    // Simulate a remount: another subscriber reads the slice.
    const observed = useGame.getState().discardSortMode;
    expect(observed).toBe('player');
  });
});

describe('loadSettings (persisted-shape migration)', () => {
  const STORAGE_KEY = 'mj.settings.v1';

  beforeEach(() => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
  });

  afterEach(() => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
  });

  it('returns DEFAULT_SETTINGS when no value is persisted', () => {
    const s = loadSettings();
    expect(s.lobbyRulePrefs).toEqual({ faanMin: 0, turnTimeoutMs: 0 });
    expect(s.felt).toBe('jade');
    expect(s.tileBack).toBe('mint');
  });

  it.each(['classic', '3d', 'auto'])(
    'uses jade and mint for %s unless a skin was saved',
    (renderer) => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ renderer }));
      expect(loadSettings()).toMatchObject({ renderer, felt: 'jade', tileBack: 'mint' });
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ renderer, felt: 'sage', tileBack: 'blue' }),
      );
      expect(loadSettings()).toMatchObject({ renderer, felt: 'sage', tileBack: 'blue' });
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ renderer, tileBack: 'plum' }));
      expect(loadSettings()).toMatchObject({ renderer, felt: 'jade', tileBack: 'plum' });
    },
  );

  it('keeps the non-web defaults when skins are omitted', () => {
    localStorage.removeItem(STORAGE_KEY);
    vi.stubGlobal('document', undefined);
    try {
      const nativeFresh = loadSettings();
      expect(nativeFresh.felt).toBe('sage');
      expect(nativeFresh.tileBack).toBe('blue');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('backfills lobbyRulePrefs when the persisted shape is pre-#372 (key absent)', () => {
    // Existing user upgrading past #372: their persisted settings
    // omit `lobbyRulePrefs` entirely. The shallow-merge fallback used
    // to handle this correctly, but only because no sub-field was
    // half-persisted. The new deep-merge keeps the same behaviour.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        felt: 'jade',
        tileBack: 'plum',
        animations: true,
        sound: false,
        discardHint: false,
        botSkills: ['simple', 'simple', 'simple'],
        autoRecordReplays: true,
        replayQuota: 25,
        tutorialsCompleted: ['basics'],
      }),
    );
    const s = loadSettings();
    expect(s.felt).toBe('jade');
    expect(s.lobbyRulePrefs).toEqual({ faanMin: 0, turnTimeoutMs: 0 });
  });

  it('deep-merges a partial lobbyRulePrefs against DEFAULT_SETTINGS', () => {
    // Devtools edit or a future migration that writes only some
    // sub-fields. The top-level spread alone would replace the whole
    // sub-object with `{ faanMin: 3 }`, leaving `turnTimeoutMs:
    // undefined` despite the type claim that it's `number`. The deep
    // merge backfills the missing field from DEFAULT_SETTINGS.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lobbyRulePrefs: { faanMin: 3 },
      }),
    );
    const s = loadSettings();
    expect(s.lobbyRulePrefs.faanMin).toBe(3);
    expect(s.lobbyRulePrefs.turnTimeoutMs).toBe(0);
  });

  it('preserves a fully-specified lobbyRulePrefs end-to-end', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lobbyRulePrefs: { faanMin: 5, turnTimeoutMs: 30_000 },
      }),
    );
    const s = loadSettings();
    expect(s.lobbyRulePrefs).toEqual({ faanMin: 5, turnTimeoutMs: 30_000 });
  });

  it('ignores stale keys (e.g. the dead `autoSort` from pre-#372 fixtures)', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        autoSort: true,
        felt: 'ocean',
        lobbyRulePrefs: { faanMin: 1, turnTimeoutMs: 0 },
      }),
    );
    const s = loadSettings();
    // The stale key is harmlessly spread into the returned object at
    // the JS level; TypeScript declares the type without it. The
    // important behaviour is that the known fields survive intact.
    expect(s.felt).toBe('ocean');
    expect(s.lobbyRulePrefs).toEqual({ faanMin: 1, turnTimeoutMs: 0 });
  });

  it('falls back to default locale when persisted locale is corrupted or invalid', () => {
    for (const bogus of ['fr-FR', '', 42, null, '__proto__', 'toString', ['en']]) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ locale: bogus, sound: false }));
      const s = loadSettings();
      expect(s.locale).toBe('en');
      expect(s.terminology).toBe('mandarin');
      expect(s.sound).toBe(false);
    }
  });

  it('keeps a saved one-handed side and turns any other value off', () => {
    for (const side of ['left', 'right', 'off']) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ thumbSide: side, sound: false }));
      expect(loadSettings().thumbSide).toBe(side);
    }
    for (const bogus of [undefined, null, '', 'LEFT', 1, true, ['left'], { side: 'left' }]) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ thumbSide: bogus, sound: false }));
      const s = loadSettings();
      expect(s.thumbSide).toBe('off');
      expect(s.sound).toBe(false);
    }
  });

  it('falls back to DEFAULT_SETTINGS on JSON parse error', () => {
    localStorage.setItem(STORAGE_KEY, '}{ not json');
    const s = loadSettings();
    expect(s).toEqual({
      renderer: 'auto',
      quality: 'auto',
      felt: 'jade',
      tileBack: 'mint',
      animations: true,
      sound: true,
      discardHint: false,
      practiceHints: false,
      confirmDiscard: false,
      thumbSide: 'off',
      tileAssist: false,
      locale: 'en',
      terminology: 'mandarin',
      botSkills: ['heuristic', 'simple', 'passive'],
      autoRecordReplays: false,
      replayQuota: 50,
      tutorialsCompleted: [],
      lobbyRulePrefs: { faanMin: 0, turnTimeoutMs: 0 },
      lobbyAccordionOpen: ['bots'],
    });
  });
});

describe('zh-HK default Cantonese claim terminology', () => {
  const STORAGE_KEY = 'mj.settings.v1';

  beforeEach(() => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
    useGame.getState().setSettings({
      locale: 'en',
      terminology: 'mandarin',
      terminologyOverridden: false,
    });
  });

  afterEach(() => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
    useGame.getState().setSettings({
      locale: 'en',
      terminology: 'mandarin',
      terminologyOverridden: false,
    });
  });

  it('maps zh-HK to cantonese and en/zh-Hans to mandarin by default', () => {
    expect(defaultTerminologyForLocale('zh-HK')).toBe('cantonese');
    expect(defaultTerminologyForLocale('en')).toBe('mandarin');
    expect(defaultTerminologyForLocale('zh-Hans')).toBe('mandarin');
  });

  it('defaults to cantonese when initialized with zh-HK and no terminology override', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ locale: 'zh-HK' }));
    const s = loadSettings();
    expect(s.locale).toBe('zh-HK');
    expect(s.terminology).toBe('cantonese');
    expect(s.terminologyOverridden).toBeUndefined();
  });

  it('auto-switches terminology across locale changes until explicitly overridden', () => {
    useGame.getState().setSettings({ locale: 'zh-HK' });
    expect(useGame.getState().settings.terminology).toBe('cantonese');

    useGame.getState().setSettings({ locale: 'zh-Hans' });
    expect(useGame.getState().settings.terminology).toBe('mandarin');

    useGame.getState().setSettings({ locale: 'zh-HK' });
    expect(useGame.getState().settings.terminology).toBe('cantonese');

    useGame.getState().setSettings({ locale: 'en' });
    expect(useGame.getState().settings.terminology).toBe('mandarin');
  });

  it('respects an explicit mandarin override across locale switches and reloads', () => {
    useGame.getState().setSettings({ terminology: 'mandarin' });
    expect(useGame.getState().settings.terminologyOverridden).toBe(true);

    useGame.getState().setSettings({ locale: 'zh-HK' });
    expect(useGame.getState().settings.terminology).toBe('mandarin');
    expect(useGame.getState().settings.terminologyOverridden).toBe(true);

    const reloaded = loadSettings();
    expect(reloaded.locale).toBe('zh-HK');
    expect(reloaded.terminology).toBe('mandarin');
    expect(reloaded.terminologyOverridden).toBe(true);
  });

  it('respects an explicit cantonese override across locale switches and reloads', () => {
    useGame.getState().setSettings({ locale: 'zh-HK' });
    useGame.getState().setSettings({ terminology: 'cantonese' });
    expect(useGame.getState().settings.terminologyOverridden).toBe(true);

    useGame.getState().setSettings({ locale: 'en' });
    expect(useGame.getState().settings.terminology).toBe('cantonese');

    useGame.getState().setSettings({ locale: 'zh-Hans' });
    expect(useGame.getState().settings.terminology).toBe('cantonese');

    const reloaded = loadSettings();
    expect(reloaded.locale).toBe('zh-Hans');
    expect(reloaded.terminology).toBe('cantonese');
    expect(reloaded.terminologyOverridden).toBe(true);
  });

  it('stays backwards-compatible with legacy mj.settings.v1 blobs', () => {
    // Legacy full blob written when user never touched terminology on English default.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ locale: 'en', terminology: 'mandarin', sound: false }),
    );
    const legacyDefault = loadSettings();
    expect(legacyDefault.terminology).toBe('mandarin');
    expect(legacyDefault.terminologyOverridden).toBeUndefined();
    useGame.setState({ settings: legacyDefault });
    useGame.getState().setSettings({ locale: 'zh-HK' });
    expect(useGame.getState().settings.terminology).toBe('cantonese');

    // Legacy explicit override: zh-HK saved with mandarin (or en saved with cantonese).
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ locale: 'zh-HK', terminology: 'mandarin' }));
    const legacyHkMandarin = loadSettings();
    expect(legacyHkMandarin.terminology).toBe('mandarin');
    expect(legacyHkMandarin.terminologyOverridden).toBe(true);

    localStorage.setItem(STORAGE_KEY, JSON.stringify({ locale: 'en', terminology: 'cantonese' }));
    const legacyEnCantonese = loadSettings();
    expect(legacyEnCantonese.terminology).toBe('cantonese');
    expect(legacyEnCantonese.terminologyOverridden).toBe(true);

    // Explicit false flag clears override and falls back to locale default.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        locale: 'zh-HK',
        terminology: 'mandarin',
        terminologyOverridden: false,
      }),
    );
    const cleared = loadSettings();
    expect(cleared.terminology).toBe('cantonese');
    expect(cleared.terminologyOverridden).toBe(false);
  });
});

describe('isActiveMatchState', () => {
  it('returns true only for live non-waiting, non-complete match states', () => {
    expect(isActiveMatchState(null)).toBe(false);
    expect(isActiveMatchState(emptyState())).toBe(false);
    expect(isActiveMatchState({ ...emptyState(), phase: 'dealing' })).toBe(true);
    expect(isActiveMatchState({ ...emptyState(), phase: 'turn' })).toBe(true);
    expect(isActiveMatchState({ ...emptyState(), phase: 'awaitingClaims' })).toBe(true);

    const eastRules = { ...emptyState().rules, matchLength: 'east' as const };
    const midHandResolved = {
      ...emptyState(eastRules),
      phase: 'resolved' as const,
      prevailingWind: 'E' as const,
      dealer: 0 as const,
      roundStartDealer: 0 as const,
    };
    expect(isActiveMatchState(midHandResolved)).toBe(true);

    const completedEast = {
      ...emptyState(eastRules),
      phase: 'resolved' as const,
      prevailingWind: 'E' as const,
      dealer: 3 as const,
      roundStartDealer: 0 as const,
      lastResult: {
        kind: 'win' as const,
        winner: 1 as const,
        from: 3 as const,
        tile: { kind: 'suit' as const, suit: 'man' as const, rank: 1 as const, copy: 0 as const },
        selfDraw: false,
        faan: 3,
        breakdown: [],
      },
    };
    expect(isActiveMatchState(completedEast)).toBe(false);
  });
});

describe('seatLabel', () => {
  it('numbers seats from 1, in the user’s language', () => {
    expect(seatLabel(0)).toBe('Seat 1');
    useGame.getState().setSettings({ locale: 'zh-HK' });
    expect(seatLabel(3)).toBe('座位 4');
    useGame.getState().setSettings({ locale: 'en' });
  });

  it('falls back to English when settings.locale is corrupted at runtime', () => {
    const prev = useGame.getState().settings;
    try {
      useGame.setState({
        settings: { ...prev, locale: 'bogus-locale' as unknown as typeof prev.locale },
      });
      expect(seatLabel(0)).toBe('Seat 1');
      useGame.setState({
        settings: { ...prev, locale: 'toString' as unknown as typeof prev.locale },
      });
      expect(seatLabel(2)).toBe('Seat 3');
    } finally {
      useGame.setState({ settings: prev });
    }
  });
});
