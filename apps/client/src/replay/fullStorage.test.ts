import { emptyState } from '@mahjong/game-logic';
import { fromByteArray } from 'base64-js';
import { gzipSync, strToU8 } from 'fflate';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getMessages } from '../i18n';
import { useGame } from '../state/game';
import { buildReplayFixture } from './fixture';
import { useRecorder } from './recorder';
import { listHeaders, loadRecord, saveRecord } from './storage';
import type { ReplayRecord } from './types';

/** What jsdom lets one origin store, in UTF-16 units. Chrome's limit is about the same. */
const STORAGE_LIMIT = 5_000_000;

/** About what the app stores besides replays while a solo match is on. */
const REST_OF_THE_APP = ' '.repeat(60_000);

let fixture: ReplayRecord;

beforeAll(() => {
  fixture = buildReplayFixture({ hands: 4 });
});

beforeEach(() => {
  localStorage.clear();
  useGame.getState().setRoomNotice(null);
  useRecorder.setState({ draft: null, savedThisMatch: false });
});

function replay(id: string): ReplayRecord {
  return { ...fixture, header: { ...fixture.header, id } };
}

/** Use up all storage but `chars`. */
function leaveRoomFor(chars: number): void {
  const used = Object.entries(localStorage).reduce((n, [k, v]) => n + k.length + v.length, 0);
  localStorage.setItem('other', ' '.repeat(STORAGE_LIMIT - used - 'other'.length - chars));
}

/** Store replays the way older builds did: gzipped, but with every frame in full. */
function storeInFull(records: ReplayRecord[]): void {
  for (const record of records) {
    const gz = gzipSync(strToU8(JSON.stringify({ version: 1, record })));
    localStorage.setItem(`mj.replay.v1.${record.header.id}`, `mjgz1:${fromByteArray(gz)}`);
  }
  const headers = records.map((r) => r.header);
  localStorage.setItem('mj.replay.v1.index', JSON.stringify({ version: 1, headers }));
}

function startMatch(): void {
  const state = { ...emptyState(), phase: 'turn' as const };
  useRecorder
    .getState()
    .startMatch({ state, you: 0, matchCode: 'AAAA', joinKind: 'solo', rules: state.rules });
}

describe('replays in a full localStorage', () => {
  it('stop being saved while the rest of the app still has room', () => {
    leaveRoomFor(300_000);
    let saved = 0;
    while (saveRecord(replay(`r${saved}`), 1000)) saved++;
    expect(saved).toBeGreaterThan(0);
    expect(listHeaders()).toHaveLength(saved);
    localStorage.setItem('mj.rest', REST_OF_THE_APP);
  });

  it('are all kept as they were when one more does not fit', () => {
    expect(saveRecord(replay('a'), 2)).toBe(true);
    expect(saveRecord(replay('b'), 2)).toBe(true);
    leaveRoomFor(1000);
    const before = new Map(Object.entries(localStorage));
    expect(saveRecord(replay('c'), 2)).toBe(false);
    const after = Object.entries(localStorage);
    expect(after).toHaveLength(before.size);
    expect(after.filter(([key, value]) => before.get(key) !== value).map(([key]) => key)).toEqual(
      [],
    );
  });

  it('that hold their frames in full are packed to make room for one more', () => {
    const old = ['a', 'b', 'c', 'd'].map(replay);
    storeInFull(old);
    leaveRoomFor(0);
    expect(saveRecord(replay('e'), 50)).toBe(true);
    expect(listHeaders().map((h) => h.id)).toEqual(['e', 'a', 'b', 'c', 'd']);
    for (const { header } of old) {
      const frames = loadRecord(header.id)?.frames;
      expect(frames).toHaveLength(fixture.frames.length);
      expect(frames?.at(-1)).toEqual(fixture.frames.at(-1));
    }
  });

  it('that hold their frames in full are packed when a match starts', () => {
    storeInFull(['a', 'b', 'c'].map(replay));
    leaveRoomFor(0);
    startMatch();
    localStorage.setItem('mj.rest', REST_OF_THE_APP);
  });
});

describe('a match that ends with no room for its replay', () => {
  const { replayNotSavedNotice, replayPartlySavedNotice } = getMessages('en');

  beforeEach(() => {
    startMatch();
    leaveRoomFor(1000);
  });

  it.each([false, true])(
    'reports a failed hand update and clears it on retry (automatic %s)',
    async (auto) => {
      localStorage.removeItem('other');
      const { onDelta, saveHand, saveExplicit } = useRecorder.getState();
      if (!auto) expect(saveExplicit(50)).toBe(true);
      leaveRoomFor(1000);
      const addHand = async () => {
        for (const { events, state } of fixture.frames) {
          onDelta(events, state);
          if (events.some((event) => event.t === 'won' || event.t === 'drawn-game')) break;
        }
        saveHand(auto, 50);
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      await addHand();
      expect(useRecorder.getState().saveFailed).toBe(true);
      expect(useRecorder.getState().savedThisMatch).toBe(!auto);
      expect(listHeaders().map((h) => loadRecord(h.id)?.frames.length)).toEqual(auto ? [] : [1]);

      localStorage.removeItem('other');
      await addHand();
      const draft = useRecorder.getState().draft!;
      expect(useRecorder.getState().saveFailed).toBe(false);
      expect(loadRecord(draft.header.id)?.frames).toHaveLength(draft.frames.length);
    },
  );

  it('resets failed manual save feedback for the next match', () => {
    expect(useRecorder.getState().saveExplicit(50)).toBe(false);
    expect(useRecorder.getState().saveFailed).toBe(true);
    startMatch();
    expect(useRecorder.getState().saveFailed).toBe(false);
  });

  it('says so in the lobby', async () => {
    useRecorder.getState().finalizeMatch(true, 50);
    await Promise.resolve();
    expect(useGame.getState().roomNotice).toBe(replayNotSavedNotice);
    expect(listHeaders()).toEqual([]);
  });

  it('says so below the reason the room closed', async () => {
    useRecorder.getState().finalizeMatch(true, 50);
    useGame.getState().setRoomNotice('The host closed the room.');
    await Promise.resolve();
    expect(useGame.getState().roomNotice).toBe(
      `The host closed the room.\n${replayNotSavedNotice}`,
    );
  });

  it('says where the replay stops when the player had saved part of it', async () => {
    const { onDelta, saveExplicit, finalizeMatch } = useRecorder.getState();
    localStorage.removeItem('other');
    expect(saveExplicit(50)).toBe(true);
    leaveRoomFor(1000);
    for (const { events, state } of fixture.frames) onDelta(events, state);
    finalizeMatch(false, 50);
    await Promise.resolve();
    expect(useGame.getState().roomNotice).toBe(replayPartlySavedNotice);
    expect(listHeaders().map((h) => loadRecord(h.id)?.frames.length)).toEqual([1]);
  });

  it('says nothing when the player did not ask to keep it', async () => {
    useRecorder.getState().finalizeMatch(false, 50);
    await Promise.resolve();
    expect(useGame.getState().roomNotice).toBeNull();
  });
});
