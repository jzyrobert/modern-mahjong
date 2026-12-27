import { describe, expect, it } from 'vitest';
import type { QuickMatchErrorCode } from '../net/quick-match';
import {
  claimTermsFor,
  getMessages,
  i18nFor,
  LOCALE_OPTIONS,
  type Locale,
  MESSAGES,
  quickMatchErrorText,
  TERMINOLOGIES,
} from './index';

describe('i18n message catalogs', () => {
  it('defines identical keys across en, zh-HK, and zh-Hans with non-empty copy', () => {
    const enKeys = Object.keys(MESSAGES.en).sort();
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const cat = getMessages(locale);
      expect(Object.keys(cat).sort()).toEqual(enKeys);
      for (const key of enKeys) {
        const val = cat[key as keyof typeof cat];
        expect(typeof val).toBe(typeof MESSAGES.en[key as keyof typeof cat]);
        if (typeof val === 'string') expect(val.trim()).not.toBe('');
      }
    }
  });

  it('exposes all three locales and both terminology options', () => {
    expect(LOCALE_OPTIONS.map((o) => o.value)).toEqual(['en', 'zh-HK', 'zh-Hans']);
    expect(TERMINOLOGIES).toEqual(['mandarin', 'cantonese']);
  });

  it('preserves exact default English + Mandarin claim terms for E2E parity', () => {
    expect(claimTermsFor('en', 'mandarin')).toEqual({
      chi: { glyph: '吃', label: 'Chi' },
      peng: { glyph: '碰', label: 'Peng' },
      gang: { glyph: '槓', label: 'Gang' },
      hu: { glyph: '糊', label: 'Win' },
      pass: { glyph: '過', label: 'Pass' },
    });
  });

  it('switches to Cantonese claim terms in en, zh-HK, and zh-Hans', () => {
    expect(claimTermsFor('en', 'cantonese')).toEqual({
      chi: { glyph: '上', label: 'Sheung' },
      peng: { glyph: '碰', label: 'Pung' },
      gang: { glyph: '槓', label: 'Kong' },
      hu: { glyph: '食糊', label: 'Sik Wu' },
      pass: { glyph: '過', label: 'Pass' },
    });

    expect(claimTermsFor('zh-HK', 'cantonese').chi.glyph).toBe('上');
    expect(claimTermsFor('zh-HK', 'cantonese').hu.glyph).toBe('食糊');
    expect(claimTermsFor('zh-HK', 'mandarin').chi.glyph).toBe('吃');

    expect(claimTermsFor('zh-Hans', 'mandarin').gang.glyph).toBe('杠');
    expect(claimTermsFor('zh-Hans', 'mandarin').hu.glyph).toBe('和');
    expect(claimTermsFor('zh-Hans', 'cantonese').chi.glyph).toBe('上');
    expect(claimTermsFor('zh-Hans', 'cantonese').hu.glyph).toBe('食糊');
  });

  it('uses Cantonese 上/上牌/上碰槓 wording in zh-HK puzzle claim copy', () => {
    const hk = getMessages('zh-HK');
    expect(hk.puzzleClaimChi).toBe('上牌組成順子，加快成手。');
    expect(hk.claimOrPassChallenge).toBe('上碰槓或過');
    expect(hk.puzzleClaimOrPassTitle).toBe('上碰槓決策（13 隻 + 對手捨牌）');
    expect(hk.puzzleClaimOrPassSubtitle).toBe(
      '對手剛打出標示的麻雀牌，請判斷應該上、碰、槓還是過。',
    );
  });

  it('preserves exact English labels for Learn CTAs and CourseFinish E2E selectors', () => {
    const en = getMessages('en');
    expect(en.learnCtaStart).toBe('Learn mahjong');
    expect(en.learnCtaContinue).toBe('Continue learning');
    expect(en.tileReference).toBe('Tile reference');
    expect(en.courseCompleteTitle).toBe('Course Complete');
    expect(en.courseReadyTitle).toBe('Ready to Practice?');
    expect(en.coursePlayGuidedHand).toBe('Play a guided hand');
    expect(en.replaysSortFaan).toBe('Highest faan');
    expect(en.replayHighlightsTitle).toBe('Match highlights');
  });

  it('localizes all Quick Match error codes across en, zh-HK, and zh-Hans', () => {
    const codes: readonly QuickMatchErrorCode[] = [
      'network_unavailable',
      'invalid_server_url',
      'unsupported',
      'rate_limited',
      'server_error',
      'invalid_match_code',
      'timeout',
      'unreachable',
      'aborted',
    ];
    for (const code of codes) {
      const en = quickMatchErrorText(code, 'en', 502);
      const hk = quickMatchErrorText(code, 'zh-HK', 502);
      const hans = quickMatchErrorText(code, 'zh-Hans', 502);
      expect(en.trim()).not.toBe('');
      expect(hk).toMatch(/\p{Script=Han}/u);
      expect(hans).toMatch(/\p{Script=Han}/u);
    }
    expect(quickMatchErrorText('server_error', 'en', 502)).toBe('Match server returned 502.');
    expect(quickMatchErrorText('server_error', 'zh-HK', 502)).toBe('對局伺服器傳回錯誤（502）。');
    expect(quickMatchErrorText('server_error', 'zh-Hans', 502)).toBe('对局服务器返回错误（502）。');
  });

  it('safely falls back to English for corrupted or prototype-key locales', () => {
    for (const bogus of ['fr-FR', 'toString', '__proto__', ''] as unknown as Locale[]) {
      expect(getMessages(bogus)).toBe(MESSAGES.en);
      expect(claimTermsFor(bogus, 'mandarin')).toEqual(claimTermsFor('en', 'mandarin'));
      expect(claimTermsFor(bogus, 'cantonese')).toEqual(claimTermsFor('en', 'cantonese'));
      expect(i18nFor(bogus, 'mandarin').locale).toBe('en');
      expect(i18nFor(bogus, 'mandarin').m.seat(0)).toBe('Seat 1');
      expect(quickMatchErrorText('timeout', bogus)).toBe(quickMatchErrorText('timeout', 'en'));
    }
  });
});
