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
 * Either pair has its third copy in a bot's hand, so no first discard
 * can spoil the lesson.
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
    en: ({ peng }) => `Claiming a ${peng.label.toLowerCase()}`,
    'zh-HK': '怎樣碰牌',
    'zh-Hans': '怎么碰牌',
  },
  blurb: {
    en: 'Turn a pair into a triplet with a discard.',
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
          en: ({ peng }) => `Claiming a ${peng.label.toLowerCase()}`,
          'zh-HK': '怎樣碰牌',
          'zh-Hans': '怎么碰牌',
        },
        body: {
          en: ({ peng }) =>
            `Hold a pair and watch for a third matching tile. If any player discards it, you can claim a ${peng.label.toLowerCase()} to make a triplet.`,
          'zh-HK': ({ peng }) =>
            `留住一對牌，留意有沒有人打出第三隻同樣的牌。任何一家打出來，你都可以叫「${peng.label}」湊成刻子。`,
          'zh-Hans': ({ peng }) =>
            `留住一对牌，留意有没有人打出第三张同样的牌。任何一家打出来，你都可以叫“${peng.label}”凑成刻子。`,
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
          en: 'Keep your pairs together. Discard a tile you have only one of, such as a lone wind or dragon.',
          'zh-HK': '留住對子，打出一隻孤張，例如單獨的風牌或三元牌。',
          'zh-Hans': '留住对子，打出一张孤张，例如单独的风牌或三元牌。',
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
          en: 'Watch each discard. The claim buttons appear when a bot plays a tile that matches one of your pairs.',
          'zh-HK': '留意每一隻捨牌。有電腦打出跟你對子相同的牌時，按鈕就會出現。',
          'zh-Hans': '留意每一张舍牌。有电脑打出跟你对子相同的牌时，按钮就会出现。',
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
          en: ({ peng }) => `Claim the ${peng.label.toLowerCase()}!`,
          'zh-HK': '碰這隻牌！',
          'zh-Hans': '碰这张牌！',
        },
        body: {
          en: ({ peng }) =>
            `That tile matches a pair in your hand. Select “${peng.label}” to show all three tiles as a triplet.`,
          'zh-HK': ({ peng }) =>
            `這隻牌配成你的對子了。按「${peng.label}」，把三隻牌翻開成一組刻子。`,
          'zh-Hans': ({ peng }) =>
            `这张牌配成你的对子了。点“${peng.label}”，把三张牌翻开成一组刻子。`,
        },
      },
      targetId: 'claim-bar',
      claim: 'peng',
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
          en: ({ peng }) =>
            `Your triplet stays face up. A ${peng.label.toLowerCase()} moves play straight to you, even if another player was due to draw. You discard next without drawing.`,
          'zh-HK': ({ peng }) =>
            `這組刻子會保持翻開。「${peng.label}」會令回合直接跳到你，即使本來輪到別人摸牌。你不用摸牌，直接打出一隻即可。`,
          'zh-Hans': ({ peng }) =>
            `这组刻子会保持翻开。“${peng.label}”会让回合直接跳到你，即使本来轮到别人摸牌。你不用摸牌，直接打出一张即可。`,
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
 * holder. `null` if no pair-and-third combination exists.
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
