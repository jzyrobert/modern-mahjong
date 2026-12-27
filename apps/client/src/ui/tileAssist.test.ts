import type { Tile } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  CORNER_TONE_HEX,
  type CornerTone,
  tileCornerIndex,
  tileCornerIndexForCell,
} from './tileAssist';

describe('tileAssist corner indices', () => {
  it('maps suit tiles to 1M-9M, 1P-9P, 1S-9S with matching tones', () => {
    const man1: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
    const pin5: Tile = { kind: 'suit', suit: 'pin', rank: 5, copy: 2 };
    const sou9: Tile = { kind: 'suit', suit: 'sou', rank: 9, copy: 3 };

    expect(tileCornerIndex(man1)).toEqual({ text: '1M', tone: 'red' });
    expect(tileCornerIndex(pin5)).toEqual({ text: '5P', tone: 'ink' });
    expect(tileCornerIndex(sou9)).toEqual({ text: '9S', tone: 'green' });
  });

  it('maps wind and dragon honors to E/S/W/N and C/F/B', () => {
    const cases: Array<[Tile, string, CornerTone]> = [
      [{ kind: 'honor', honor: 'E', copy: 0 }, 'E', 'ink'],
      [{ kind: 'honor', honor: 'S', copy: 0 }, 'S', 'ink'],
      [{ kind: 'honor', honor: 'W', copy: 0 }, 'W', 'ink'],
      [{ kind: 'honor', honor: 'N', copy: 0 }, 'N', 'ink'],
      [{ kind: 'honor', honor: 'Z', copy: 0 }, 'C', 'red'],
      [{ kind: 'honor', honor: 'F', copy: 0 }, 'F', 'green'],
      [{ kind: 'honor', honor: 'B', copy: 0 }, 'B', 'ink'],
    ];
    for (const [tile, text, tone] of cases) {
      expect(tileCornerIndex(tile)).toEqual({ text, tone });
      expect(CORNER_TONE_HEX[tone]).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('covers all 34 atlas cells and returns null outside 0..33', () => {
    expect(tileCornerIndexForCell(0)).toEqual({ text: '1M', tone: 'red' });
    expect(tileCornerIndexForCell(8)).toEqual({ text: '9M', tone: 'red' });
    expect(tileCornerIndexForCell(9)).toEqual({ text: '1P', tone: 'ink' });
    expect(tileCornerIndexForCell(18)).toEqual({ text: '1S', tone: 'green' });
    expect(tileCornerIndexForCell(27)).toEqual({ text: 'E', tone: 'ink' });
    expect(tileCornerIndexForCell(31)).toEqual({ text: 'C', tone: 'red' });
    expect(tileCornerIndexForCell(32)).toEqual({ text: 'F', tone: 'green' });
    expect(tileCornerIndexForCell(33)).toEqual({ text: 'B', tone: 'ink' });

    for (let c = 0; c < 34; c++) {
      expect(tileCornerIndexForCell(c)).not.toBeNull();
    }
    expect(tileCornerIndexForCell(-1)).toBeNull();
    expect(tileCornerIndexForCell(34)).toBeNull();
  });
});
