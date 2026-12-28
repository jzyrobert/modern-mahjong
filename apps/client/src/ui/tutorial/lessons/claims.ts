import type { Tile } from '@mahjong/game-logic';
import { chiOptions } from '@mahjong/game-logic';
import type { Lesson, LessonBotScripts } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Claims lesson — the chi walkthrough. Builds on basics + safety
 * by introducing the claim window. Seat 3's first discard is
 * chosen reactively: after the user makes their opening discard,
 * `setupAfterFirstDiscard` scans bot 3's hand for a face that
 * gives the user *exactly one* chi option against their remaining
 * tiles, then writes that tile into
 * `globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[3]` so the solo
 * transport's `withTestScript` shim picks it up on bot 3's first
 * `pickDiscard` call. This means whatever tile the user opens
 * with — including the man tiles the lesson originally needed
 * them to keep — they still see a single, unambiguous chi
 * opportunity rather than a hung lesson or a multi-option picker.
 *
 * Single-option preference: the `<ClaimBar>` opens a sub-picker
 * when the user has multiple chi completions for the same
 * discard, which the lesson copy doesn't walk through. Picking a
 * tile with `chiOptions().length === 1` keeps the experience to
 * one tap.
 */
export const claimsLesson: Lesson = {
  id: 'claims',
  title: {
    en: ({ chi }) => `Claiming a ${chi.label.toLowerCase()}`,
    'zh-HK': ({ chi }) => `怎樣${chi.label}牌`,
    'zh-Hans': ({ chi }) => `怎么${chi.label}牌`,
  },
  blurb: {
    en: 'Complete a run with the left player’s discard.',
    'zh-HK': '上家打出你要的牌，拿過來湊成順子。',
    'zh-Hans': '上家打出你要的牌，拿过来凑成顺子。',
  },
  seed: 5,
  dealer: 0,
  // Bot 3's discard is chosen at runtime in `setupAfterFirstDiscard`.
  botScripts: {},
  setupAfterFirstDiscard: (state) => {
    const userHand = state.hands[0];
    const bot3Hand = state.hands[3];
    const tile = pickSingleChiCompletion(userHand, bot3Hand);
    if (!tile) return;
    const w = globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: LessonBotScripts };
    const scripts: LessonBotScripts = { ...(w.__MAHJONG_TEST_BOT_SCRIPTS__ ?? {}) };
    scripts[3] = { ...(scripts[3] ?? {}), discards: [tile] };
    w.__MAHJONG_TEST_BOT_SCRIPTS__ = scripts;
  },
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Claiming a tile',
          'zh-HK': '拿別人打出的牌',
          'zh-Hans': '拿别人打出的牌',
        },
        body: {
          en: ({ chi }) =>
            `You can take the left player’s discard if it completes a run of three numbers in one suit. That claim is called a ${chi.label.toLowerCase()}. First, choose a tile to discard.`,
          'zh-HK': ({ chi }) =>
            `坐在你左邊的上家打出能湊成同花色三隻連續順子的牌，就可以叫「${chi.label}」拿過來。先打出一隻不需要的牌。`,
          'zh-Hans': ({ chi }) =>
            `坐在你左边的上家打出能凑成同花色三张连续顺子的牌，就可以叫“${chi.label}”拿过来。先打出一张不需要的牌。`,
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
          en: 'Discard a tile you can spare. A lone wind or dragon is a good choice here because it can’t form a run.',
          'zh-HK': '打出一隻不需要的牌。孤張風牌或三元牌湊不成順子，這裏很適合先打走。',
          'zh-Hans': '打出一张不需要的牌。孤张风牌或三元牌凑不成顺子，这里很适合先打掉。',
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
          en: ({ chi }) =>
            `Watch the player on your left. Only their discard can give you a ${chi.label.toLowerCase()}. When it fits your run, the claim buttons appear.`,
          'zh-HK': ({ chi }) =>
            `留意坐在你左邊的上家，只有他打出的牌才可以「${chi.label}」。牌合用時，按鈕就會出現。`,
          'zh-Hans': ({ chi }) =>
            `留意坐在你左边的上家，只有他打出的牌才可以“${chi.label}”。牌合用时，按钮就会出现。`,
        },
      },
      // Anchor on the discard pool so the caption docks at the top
      // and the user can see tiles landing while the bots play. The
      // `claim-bar` target isn't registered yet — it only mounts when
      // an actual claim option exists — so previously the 'claim'
      // step rendered with no halo and the caption sat dead-centre
      // before bot 3 had even drawn, which let the user dismiss the
      // popup before the chi button ever appeared.
      targetId: 'shared-discards',
      // Advance only when the engine actually parks at seat 3's
      // discard awaiting a claim. Intermediate `awaitingClaims`
      // states from bots 1 and 2 don't qualify (`lastDiscard.from`
      // discriminates) and they pass through immediately anyway
      // since the lesson forces passive bots.
      completedWhen: (state) => state.phase === 'awaitingClaims' && state.lastDiscard?.from === 3,
    },
    {
      id: 'claim',
      caption: {
        title: {
          en: ({ chi }) => `Claim the ${chi.label.toLowerCase()}!`,
          'zh-HK': ({ chi }) => `${chi.label}這隻牌！`,
          'zh-Hans': ({ chi }) => `${chi.label}这张牌！`,
        },
        body: {
          en: ({ chi }) =>
            `That discard completes your run. Select “${chi.label}” to take it in place of your next draw.`,
          'zh-HK': ({ chi }) =>
            `上家這隻牌湊成你的順子了。按「${chi.label}」拿過來，代替下次摸牌。`,
          'zh-Hans': ({ chi }) =>
            `上家这张牌凑成你的顺子了。点“${chi.label}”拿过来，代替下次摸牌。`,
        },
      },
      targetId: 'claim-bar',
      claim: 'chi',
      // Auto-advance once the user actually claims — `melds[0]`
      // grows by one entry when chi is accepted. Prefer length
      // comparison over kind checking; that survives future meld
      // shape changes.
      completedWhen: (state) => state.melds[0].length >= 1,
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: ({ chi, peng, gang }) =>
            `Your run stays face up. You discard next. A ${chi.label.toLowerCase()} comes only from the left. You can claim any player’s discard for a ${peng.label.toLowerCase()} with two matching tiles or a ${gang.label.toLowerCase()} with three.`,
          'zh-HK': ({ chi, peng, gang }) =>
            `這組順子會保持翻開，然後輪到你打牌。「${chi.label}」只能拿上家的牌，手上有兩隻同樣的牌可以對任何一家叫「${peng.label}」，有三隻就可以叫「${gang.label}」。`,
          'zh-Hans': ({ chi, peng, gang }) =>
            `这组顺子会保持翻开，然后轮到你打牌。“${chi.label}”只能拿上家的牌，手里有两张同样的牌可以对任何一家叫“${peng.label}”，有三张就可以叫“${gang.label}”。`,
        },
      },
    },
  ],
};

/**
 * Walk bot 3's hand looking for a face whose `chiOptions(userHand,
 * tile).length === 1` — i.e., the user has exactly one chi
 * completion for that tile, so the in-game `<ClaimBar>` won't
 * open a multi-option picker. Falls back to any tile that gives
 * at least one chi if no single-option face exists, then to
 * `null` if the user can't chi anything bot 3 holds. The hand is
 * scanned once and the first match wins — chi semantics are
 * face-based, so the specific copy doesn't matter.
 */
function pickSingleChiCompletion(
  userHand: readonly Tile[],
  bot3Hand: readonly Tile[],
): Tile | null {
  // Dedupe by face so we don't reconsider the same tile twice.
  const seen = new Set<string>();
  let fallback: Tile | null = null;
  for (const tile of bot3Hand) {
    const key = faceKey(tile);
    if (seen.has(key)) continue;
    seen.add(key);
    const options = chiOptions(userHand, tile);
    if (options.length === 1) return tile;
    if (options.length >= 1 && fallback === null) fallback = tile;
  }
  return fallback;
}

function faceKey(t: Tile): string {
  return t.kind === 'suit' ? `${t.suit}-${t.rank}` : `h-${t.honor}`;
}
