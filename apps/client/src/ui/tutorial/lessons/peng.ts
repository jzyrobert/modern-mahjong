import type { Seat, Tile } from '@mahjong/game-logic';
import { sameFace } from '@mahjong/game-logic';
import type { Lesson, LessonBotScripts } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Peng lesson — claim the third copy of a face the user already
 * holds a pair of. Mechanically the smaller sibling of `claims.ts`
 * (chi): the `<ClaimBar>` peng button never opens a sub-picker (a
 * peng claim is unambiguous — three of the same face), so we don't
 * need single-option seed engineering.
 *
 * Approach mirrors `claims.ts`:
 * - Pick a seed where seat 0 holds at least one pair after their
 *   opening discard AND a bot holds the third copy. Seed `140`
 *   gives seat 0 `1s 2s 3m 4s 5s 5s 6s 6s 7p 9p HB HE HF HN` —
 *   two pairs (5s, 6s); seat 1 holds a 6s. Honours sort last, so
 *   the user's "tap the last tile" reflex (nudged by the discard
 *   caption) drops `HN` and preserves both pairs.
 * - Reactively script a bot's first discard via
 *   `__MAHJONG_TEST_BOT_SCRIPTS__` in `setupAfterFirstDiscard` so
 *   the discard matches whichever pair the user still holds. The
 *   reactive shape survives the user discarding into one of their
 *   pairs — we just pick a different pair to peng on.
 *
 * If the user's first discard breaks every pair, the lesson hangs
 * gracefully on the "watch the bots" step (same fail mode as
 * `claims.ts`'s no-chi-options branch). The discard caption nudges
 * the user toward an honour tile at the end of their hand to
 * reduce the silent-hang surface.
 */
export const pengLesson: Lesson = {
  id: 'peng',
  // Seed `140` lands seat 0 at `1s 2s 3m 4s 5s 5s 6s 6s 7p 9p HB
  // HE HF HN` with seat 1 holding a 6s. Two pairs (5s, 6s) make
  // the lesson robust to the user discarding into one of them —
  // the other still gets peng'd. The seed search ranged over 1–
  // 200; this was the earliest seat-1 holder with a non-honour
  // pair (so the suggested "discard the last tile" reflex never
  // breaks the engineered peng opportunity).
  seed: 140,
  dealer: 0,
  title: {
    en: 'Claiming a peng',
    'zh-HK': '怎樣碰牌',
    'zh-Hans': '怎么碰牌',
  },
  blurb: {
    en: "Grab an opponent's discard when it matches a pair you already hold.",
    'zh-HK': '你有一對，別人打出第三隻，就碰過來。',
    'zh-Hans': '你有一对，别人打出第三张，就碰过来。',
  },
  // Bot script is decided at runtime in `setupAfterFirstDiscard`.
  botScripts: {},
  setupAfterFirstDiscard: (state) => {
    const userHand = state.hands[0];
    const pick = pickPengTarget(userHand, [state.hands[1], state.hands[2], state.hands[3]]);
    if (!pick) return;
    const w = globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: LessonBotScripts };
    const scripts: LessonBotScripts = { ...(w.__MAHJONG_TEST_BOT_SCRIPTS__ ?? {}) };
    scripts[pick.seat] = { ...(scripts[pick.seat] ?? {}), discards: [pick.tile] };
    w.__MAHJONG_TEST_BOT_SCRIPTS__ = scripts;
  },
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Claiming a peng',
          'zh-HK': '怎樣碰牌',
          'zh-Hans': '怎么碰牌',
        },
        body: {
          en: "When you hold a pair and an opponent discards the third copy of that same face, you can call 'peng' to grab it — same as chi, but for triples instead of sequences. Peng works on any seat's discard, not just the player before you.",
          'zh-HK': ({ chi }) =>
            `你手上有一對，對手打出第三隻一樣的牌，就可以叫「碰」拿過來。跟「${chi.label}」差不多，不過湊的是三隻一樣的刻子；而且哪一家打的都可以碰，不只是上家。`,
          'zh-Hans': ({ chi }) =>
            `你手里有一对，对手打出第三张一样的牌，就可以叫“碰”拿过来。跟“${chi.label}”差不多，不过凑的是三张一样的刻子；而且哪一家打的都能碰，不只是上家。`,
        },
      },
    },
    {
      id: 'discard',
      caption: {
        title: {
          en: 'Take your first turn',
          'zh-HK': '先打一隻牌',
          'zh-Hans': '先打一张牌',
        },
        body: {
          en: 'Tap any tile *except* a pair you might want to peng. Your honour tiles at the end of your hand are usually safe — they’re rare singles. Once you discard, the bots will play and one of them will throw a tile that matches a pair in your hand.',
          'zh-HK':
            '按任何一隻牌打出，但不要拆開對子，留着等碰。手牌最尾的番子多數是孤張，打走也不可惜。之後會有電腦打出一隻跟你對子一樣的牌。',
          'zh-Hans':
            '点任意一张牌打出，但不要拆开对子，留着等碰。手牌最后的字牌多半是孤张，打掉也不可惜。之后会有电脑打出一张跟你对子一样的牌。',
        },
      },
      targetId: 'own-hand',
      completedWhen: (state) => (state.discards[0]?.length ?? 0) >= 1,
    },
    {
      id: 'watch',
      caption: {
        title: {
          en: 'Watch the bots play',
          'zh-HK': '看電腦打牌',
          'zh-Hans': '看电脑打牌',
        },
        body: {
          en: "The other seats take their turns. Peng can be called on any seat's discard — when a bot throws a tile matching one of your pairs, the claim bar will light up.",
          'zh-HK':
            '電腦輪流打牌。哪一家打的牌都可以碰，一有電腦打出跟你對子一樣的牌，按鈕就會彈出來。',
          'zh-Hans':
            '电脑轮流打牌。哪一家打的牌都能碰，一有电脑打出跟你对子一样的牌，按钮就会弹出来。',
        },
      },
      // Anchor on the shared discard pool — `claim-bar` doesn't
      // mount until the engine parks at the right `awaitingClaims`
      // state, so previewing it here would render dead-centre with
      // no halo (same constraint as `claims.ts`).
      targetId: 'shared-discards',
      // Advance only when the engine parks at a claim window with a
      // discard from a bot whose face matches one of the user's
      // pairs. Intermediate `awaitingClaims` states from discards
      // the user can't peng on don't qualify; passive bots resolve
      // them through the engine's pre-filled passes.
      completedWhen: (state) => {
        if (state.phase !== 'awaitingClaims') return false;
        const ld = state.lastDiscard;
        if (!ld || ld.from === 0) return false;
        const hand = state.hands[0];
        let copies = 0;
        for (const t of hand) if (sameFace(t, ld.tile)) copies++;
        return copies >= 2;
      },
    },
    {
      id: 'claim',
      caption: {
        title: {
          en: 'Claim the peng!',
          'zh-HK': '碰這隻牌！',
          'zh-Hans': '碰这张牌！',
        },
        body: {
          en: 'A bot just discarded the third copy of one of your pairs. Tap "Peng" to grab it — your pair becomes an exposed triple.',
          'zh-HK': '電腦剛打出第三隻，跟你的對子一樣。按「碰」拿過來，對子就變成翻開的刻子。',
          'zh-Hans': '电脑刚打出第三张，跟你的对子一样。点“碰”拿过来，对子就变成翻开的刻子。',
        },
      },
      targetId: 'claim-bar',
      // Auto-advance once the claim lands. Same `melds[0]` length
      // predicate as `claims.ts` — it survives future meld shape
      // changes and avoids coupling to a specific meld kind.
      completedWhen: (state) => state.melds[0].length >= 1,
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: "That's peng. Same as chi, the claim pulls you out of turn order — your meld is locked face-up, and now it's your turn to discard. Peng is the most common claim; you'll lean on it whenever a pair you're holding sees its third copy hit the table.",
          'zh-HK': ({ chi }) =>
            `這就是碰。跟「${chi.label}」一樣，碰完不用等，馬上輪到你打牌，而這組牌翻開之後就不能再改。碰是最常用的一招，手上有對子，就多留意第三隻幾時出現。`,
          'zh-Hans': ({ chi }) =>
            `这就是碰。跟“${chi.label}”一样，碰完不用等，马上轮到你打牌，而这组牌翻开之后就不能再改。碰是最常用的一招，手里有对子，就多留意第三张什么时候出现。`,
        },
      },
    },
  ],
};

/**
 * Look for a pair in the user's hand whose third copy is held by
 * at least one bot. Returns the seat to script and the tile to
 * discard. Walks bots in seat order (1 → 2 → 3) so earlier seats
 * fire sooner — the lesson resolves faster when seat 1 is the
 * holder. Falls back to `null` if no pair-and-third combination
 * exists (silent-hang fallback, same as `claims.ts`).
 */
function pickPengTarget(
  userHand: readonly Tile[],
  botHands: readonly [readonly Tile[], readonly Tile[], readonly Tile[]],
): { seat: Seat; tile: Tile } | null {
  // Group user's hand by face; any face with count >= 2 is a
  // peng candidate.
  const seen = new Set<string>();
  const pairs: Tile[] = [];
  for (const t of userHand) {
    const key = faceKey(t);
    if (seen.has(key)) continue;
    let count = 0;
    for (const u of userHand) if (sameFace(u, t)) count++;
    if (count >= 2) {
      pairs.push(t);
      seen.add(key);
    } else {
      seen.add(key);
    }
  }
  // Walk seats 1 → 2 → 3 and pick the first (pair, holder) match.
  for (const seat of [1, 2, 3] as const) {
    const botHand = botHands[seat - 1];
    if (!botHand) continue;
    for (const tile of pairs) {
      // Skip if the user already holds 4 — peng needs the third,
      // not a fourth copy (that would be a gang, not a peng).
      let inHand = 0;
      for (const u of userHand) if (sameFace(u, tile)) inHand++;
      if (inHand >= 4) continue;
      if (botHand.some((t) => sameFace(t, tile))) {
        return { seat, tile };
      }
    }
  }
  return null;
}

function faceKey(t: Tile): string {
  return t.kind === 'suit' ? `${t.suit}-${t.rank}` : `h-${t.honor}`;
}
