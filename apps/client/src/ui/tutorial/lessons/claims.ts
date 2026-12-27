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
    en: 'Claiming a chi',
    'zh-HK': ({ chi }) => `怎樣${chi.label}牌`,
    'zh-Hans': ({ chi }) => `怎么${chi.label}牌`,
  },
  blurb: {
    en: 'Grab an opponent’s discard to complete a sequence in your hand.',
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
          en: "When the player on your left discards a tile that finishes a 3-tile run, you can call 'chi' to take it instead of drawing. First, discard any tile you don't need.",
          'zh-HK': ({ chi }) =>
            `坐在你左邊的是上家。他打出的牌剛好幫你湊成三隻連續的順子，你就可以叫「${chi.label}」拿過來，代替摸牌。先打走一隻用不着的牌吧。`,
          'zh-Hans': ({ chi }) =>
            `坐在你左边的是上家。他打出的牌刚好帮你凑成三张连续的顺子，你就可以叫“${chi.label}”拿过来，代替摸牌。先打出一张用不着的牌吧。`,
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
          en: "Tap any tile to discard — single winds or dragons at the right end of your hand can't form runs, so dropping one keeps your run options open. Next, the player on your left will throw a tile you can claim.",
          'zh-HK': ({ chi }) =>
            `按任何一隻牌打出。手牌最右邊單獨的番子湊不成順子，打走它就不會浪費湊順子的機會。之後上家會打出一隻你可以「${chi.label}」的牌。`,
          'zh-Hans': ({ chi }) =>
            `点任意一张牌打出。手牌最右边单独的字牌凑不成顺子，打掉它就不会浪费凑顺子的机会。之后上家会打出一张你可以“${chi.label}”的牌。`,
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
          en: 'The bots take their turns. You can only chi a discard from the player on your left, right before your turn. When they drop a tile that fits your run, the Claim bar will pop up.',
          'zh-HK': ({ chi }) =>
            `電腦輪流打牌。只有坐在你左邊的上家打出的牌，你才可以「${chi.label}」，因為他之後就輪到你。他打出合用的牌時，按鈕就會彈出來。`,
          'zh-Hans': ({ chi }) =>
            `电脑轮流打牌。只有坐在你左边的上家打出的牌，你才可以“${chi.label}”，因为他之后就轮到你。他打出合用的牌时，按钮就会弹出来。`,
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
          en: 'Claim the chi!',
          'zh-HK': ({ chi }) => `${chi.label}這隻牌！`,
          'zh-Hans': ({ chi }) => `${chi.label}这张牌！`,
        },
        body: {
          en: 'The player on your left just discarded a tile that finishes your run. Tap "Chi" to claim it instead of drawing.',
          'zh-HK': ({ chi }) =>
            `上家剛打出的牌，正好湊成你的順子。按「${chi.label}」拿過來，代替摸牌。`,
          'zh-Hans': ({ chi }) =>
            `上家刚打出的牌，正好凑成你的顺子。点“${chi.label}”拿过来，代替摸牌。`,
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
          en: 'Nice! Claiming locks that 3-tile group face up and passes the turn to you to discard. Chi only works from the left player; Peng (3 of a kind) and Gang (4 of a kind) work from any player.',
          'zh-HK': ({ chi }) =>
            `漂亮！這三隻牌會翻開放好，不能再改，然後輪到你打牌。「${chi.label}」只可以拿上家的牌；「碰」（三隻一樣）和「槓」（四隻一樣）就哪一家打的都可以拿。`,
          'zh-Hans': ({ chi }) =>
            `漂亮！这三张牌会翻开放好，不能再改，然后轮到你打牌。“${chi.label}”只能拿上家的牌；“碰”（三张一样）和“杠”（四张一样）则哪一家打的都能拿。`,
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
