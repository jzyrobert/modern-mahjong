import { describe, expect, test } from 'vitest';
import { encodeQrMatrix, formatInfoBitsForLevelL } from './qrEncode';

function hasFinderAt(modules: boolean[][], top: number, left: number): boolean {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const expected =
        r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      if (modules[top + r]?.[left + c] !== expected) return false;
    }
  }
  return true;
}

describe('qrEncode', () => {
  test('BCH(15,5) format info matches ISO/IEC 18004 Annex C for EC-L mask 0..7', () => {
    // Canonical ISO/IEC 18004 Annex C values for EC Level L (01), masks 0..7:
    const expected = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];
    for (let mask = 0; mask < 8; mask++) {
      expect(formatInfoBitsForLevelL(mask)).toBe(expected[mask]);
    }
  });

  test('encodes short payloads as Version 1 (21×21) with valid finders, timing & dark module', () => {
    const qr = encodeQrMatrix('HELLO');
    expect(qr.version).toBe(1);
    expect(qr.size).toBe(21);
    expect(qr.modules).toHaveLength(21);
    expect(hasFinderAt(qr.modules, 0, 0)).toBe(true);
    expect(hasFinderAt(qr.modules, 0, 14)).toBe(true);
    expect(hasFinderAt(qr.modules, 14, 0)).toBe(true);
    // Dark module at (4*v + 9, 8) = (13, 8).
    expect(qr.modules[13]![8]).toBe(true);
    // Alternating timing patterns along row 6 and column 6 between finders.
    for (let i = 8; i < 13; i++) {
      expect(qr.modules[6]![i]).toBe(i % 2 === 0);
      expect(qr.modules[i]![6]).toBe(i % 2 === 0);
    }
  });

  test('encodes typical LAN join URLs cleanly (Version 3, 29×29) with alignment pattern', () => {
    const url = 'http://192.168.1.42:7777/match?code=ABCDE';
    const qr = encodeQrMatrix(url);
    expect(qr.version).toBe(3);
    expect(qr.size).toBe(29);
    expect(hasFinderAt(qr.modules, 0, 0)).toBe(true);
    expect(hasFinderAt(qr.modules, 0, 22)).toBe(true);
    expect(hasFinderAt(qr.modules, 22, 0)).toBe(true);
    // V3 alignment pattern centered at (22, 22): dark center, light ring, dark 5×5 border.
    expect(qr.modules[22]![22]).toBe(true);
    expect(qr.modules[21]![22]).toBe(false);
    expect(qr.modules[20]![20]).toBe(true);
    expect(qr.modules[21]![8]).toBe(true); // dark module (29 - 8, 8)
  });

  test('handles Version 6 multi-block interleaving (up to 134 bytes) and rejects overflow', () => {
    const payload = `http://192.168.100.254:7777/match?code=ABCDE&pad=${'x'.repeat(70)}`;
    const qr = encodeQrMatrix(payload);
    expect(qr.version).toBe(6);
    expect(qr.size).toBe(41);
    expect(hasFinderAt(qr.modules, 0, 0)).toBe(true);
    expect(hasFinderAt(qr.modules, 0, 34)).toBe(true);
    expect(hasFinderAt(qr.modules, 34, 0)).toBe(true);
    expect(() => encodeQrMatrix('a'.repeat(135))).toThrow(/too long/i);
  });

  test('output is deterministic and format info copies match', () => {
    const url = 'http://10.0.0.5:7777/match?code=HKMNP';
    const a = encodeQrMatrix(url);
    const b = encodeQrMatrix(url);
    expect(a).toEqual(b);
    // Verify MSB (bit 14) matches between copy 1 (8,0) and copy 2 (size-1, 8).
    expect(a.modules[8]![0]).toBe(a.modules[a.size - 1]![8]);
    // Verify LSB (bit 0) matches between copy 1 (0,8) and copy 2 (8, size-1).
    expect(a.modules[0]![8]).toBe(a.modules[8]![a.size - 1]);
  });
});
