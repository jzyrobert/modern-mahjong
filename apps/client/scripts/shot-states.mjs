/**
 * State recipes for `scripts/shot.mjs`. Each recipe is a list of steps
 * the verifier replays against a fresh page. Adding a state = adding
 * a recipe here. Keep recipes deterministic: pin seeds, zero bot
 * pacing, use test hooks (`__MAHJONG_TEST_*`) over wall-clock waits.
 *
 * Step kinds:
 *   { goto: '/path' }                      navigate (query params allowed)
 *   { click: 'role=button[name="…"]' }     any Playwright selector / locator string
 *   { clickTestId: 'own-hand-tile', nth: 0 }
 *   { dragTestId: 'own-hand-tile', from: 0, to: 3, dx?, dy?, hold?: true }  pointer drag between two targets
 *   { waitFor: selector, state?: 'visible'|'hidden', timeout? }
 *   { waitForText: 'Lobby' }
 *   { waitMs: 400 }                        settle animations (use sparingly)
 *   { waitForSettled: '[data-reveal]' }    every match has finished its CSS animations and is opaque
 *   { waitForFunction: 'js expression' }   polls until the expression is truthy
 *   { evaluate: 'js source' }              runs in page
 *   { setSettings: { felt: 'jade' } }      patches useGame.settings via the test hook
 *   { waitForPerf: true }                  waits until __MAHJONG_PERF__ published ≥ 2 samples
   { dismissDice: true }                  taps the opening-rolls overlay away if it is showing
   { clickUntil: { click, text } }        click + wait for text, retried (dismissing dice) up to 6×
   { waitForOwnHand: true }               waits for the first own-hand-tile hit target
   { waitForDrawCue: true }               waits for wall-draw-next, passing incidental claims
   { waitForClaimButton: 'Chi' }          waits for that claim button, passing incidental claims that do not offer it
   { playTurns: n }                       draw + discard n times (bots respond in between)
   { openSettings: true }                 opens the in-match settings surface
   { startTutorial: 'basics' }            launches a lesson from the lobby
   { clickTutorialNext: true }            presses the caption card's CTA
   { initScript: 'js source' }            addInitScript — globals the app reads at boot
   { clickLastOwnTile: true }             taps the rightmost own-hand tile (the honour singleton the lessons ask for)
   { resizeViewport: { width, height } }  grows / shrinks the viewport after load (a URL bar retracting)
 *
 * A recipe may also carry `viewport: 'phone-landscape' | { width, height, dpr }`
 * to pin its own viewport regardless of the CLI `--viewport`.
 *
 * `owner` is the subsystem the state belongs to (used by STATUS.json).
 * `budget` overrides the default per-subsystem perf budget. `noScene`
 * (or `scene: false`) marks a state that renders a classic DOM view
 * even under the 3D renderer (pre-game lobby) so the WebGL budget isn't
 * applied and the budget check doesn't wait for `__MAHJONG_PERF__`.
 */

/**
 * Claim state: seed 30 deals the user (dealer, seat 0) a pair that bot 1
 * also holds one copy of. After the deal, read the hands, script bot 1
 * to discard that face on its first turn (`__MAHJONG_TEST_BOT_SCRIPTS__`,
 * the same hook `e2e/claim-bar-options.spec.ts` uses) and discard a
 * *different* face from the user's hand so the peng stays legal.
 */
const CLAIM_INIT = `
globalThis.__MAHJONG_TEST_SEED__ = 30;
globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
`;
const CLAIM_SETUP = `
(() => {
  const s = globalThis.__MAHJONG_TEST_GET_STATE__();
  if (!s.state || s.you === null) throw new Error('no state');
  const key = (t) => (t.kind === 'suit' ? 's:' + t.suit + ':' + t.rank : 'h:' + t.honor);
  const mine = s.state.hands[s.you];
  const counts = new Map();
  for (const t of mine) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
  const botFaces = new Set(s.state.hands[1].map(key));
  const target = mine.find((t) => counts.get(key(t)) >= 2 && botFaces.has(key(t)));
  if (!target) throw new Error('no peng-able face in dealt hand');
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[1] = { discards: [target] };
  // Discard a tile of another face via its projected hit-target (the
  // buttons' accessible names start with the tile name, e.g. "5 pin").
  const name = (t) => (t.kind === 'suit' ? t.rank + ' ' + t.suit : ({ E: 'East wind', S: 'South wind', W: 'West wind', N: 'North wind', Z: 'Red dragon', F: 'Green dragon', B: 'White dragon' })[t.honor]);
  const avoid = name(target);
  const buttons = [...document.querySelectorAll('[data-testid="own-hand-tile"]')];
  const btn = buttons.find((b) => !(b.getAttribute('aria-label') || '').startsWith(avoid));
  if (!btn) throw new Error('no discardable hit-target');
  btn.click();
})();
`;

/**
 * Two melds (`match-two-melds`): seed 41 deals the user (dealer, seat 0)
 * a pair bot 1 holds one of (a peng) and two consecutive suit tiles whose
 * run bot 3 — the seat before the user, the only one a chi can come
 * from — holds a completing tile of, in exactly one shape. Scripting
 * both discards leaves the user with 13 − 3 − 3 = 7 concealed tiles,
 * eight once the next draw lands: the smallest hand the phone-portrait
 * held hand still has to split across two rows (round-4 feedback: at
 * 7 + the drawn tile the single row overflowed both edges).
 */
const TWO_MELDS_INIT = `
globalThis.__MAHJONG_TEST_SEED__ = 41;
globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 600;
// Unscripted bot claims flip a coin (\`passiveBot.pickClaim\`); a bot peng
// on the user's discard would reorder the turns and the chi feed.
globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__ = true;
`;
const TILE_NAME_JS = `
  const name = (t) => (t.kind === 'suit' ? t.rank + ' ' + t.suit : ({ E: 'East wind', S: 'South wind', W: 'West wind', N: 'North wind', Z: 'Red dragon', F: 'Green dragon', B: 'White dragon' })[t.honor]);
  const discardAvoiding = (avoid) => {
    const buttons = [...document.querySelectorAll('[data-testid="own-hand-tile"]')];
    const btn = buttons.find((b) => !avoid.some((a) => (b.getAttribute('aria-label') || '').startsWith(a)));
    if (!btn) throw new Error('no discardable hit-target');
    btn.click();
  };
`;
const TWO_MELDS_SETUP = `
(() => {
  const s = globalThis.__MAHJONG_TEST_GET_STATE__();
  if (!s.state || s.you === null) throw new Error('no state');
  const key = (t) => (t.kind === 'suit' ? 's:' + t.suit + ':' + t.rank : 'h:' + t.honor);
  const mine = s.state.hands[s.you];
  const counts = new Map();
  for (const t of mine) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
  const bot1 = new Set(s.state.hands[1].map(key));
  const bot3 = new Set(s.state.hands[3].map(key));
  const peng = mine.find((t) => counts.get(key(t)) === 2 && bot1.has(key(t)));
  if (!peng) throw new Error('no peng-able pair in the dealt hand');
  // A run r, r+1 the user holds singly, completed by a tile bot 3 holds,
  // with no other neighbour held (so the claim bar offers one Chi).
  let chi = null;
  for (const suit of ['man', 'pin', 'sou']) {
    const has = (r) => counts.get('s:' + suit + ':' + r) ?? 0;
    for (let r = 1; r <= 8 && !chi; r++) {
      if (has(r) !== 1 || has(r + 1) !== 1) continue;
      for (const x of [r - 1, r + 2]) {
        if (x < 1 || x > 9 || has(x) > 0 || !bot3.has('s:' + suit + ':' + x)) continue;
        const neighbours = [x - 2, x - 1, x + 1, x + 2].filter((q) => q >= 1 && q <= 9 && has(q) > 0);
        if (neighbours.length === 2) { chi = { suit, keep: [r, r + 1], tile: { kind: 'suit', suit, rank: x } }; break; }
      }
    }
  }
  if (!chi) throw new Error('no single-shape chi bot 3 can feed');
  if (key(peng).startsWith('s:' + chi.suit + ':') && chi.keep.includes(peng.rank)) throw new Error('peng pair overlaps the chi run');
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[1] = { discards: [peng] };
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[3] = { discards: [chi.tile] };
  ${TILE_NAME_JS}
  const avoid = [name(peng), ...chi.keep.map((r) => r + ' ' + chi.suit)];
  globalThis.__SHOT_TWO_MELDS_AVOID__ = avoid;
  discardAvoiding(avoid);
})();
`;
/** After the peng: discard again, still keeping the chi run in hand. */
const TWO_MELDS_DISCARD_KEEP_RUN = `
(() => {
  ${TILE_NAME_JS}
  discardAvoiding(globalThis.__SHOT_TWO_MELDS_AVOID__ ?? []);
})();
`;

/**
 * `match-own-meld-near-wall`: seed 36 rolls dealer 0 with the break on
 * the *far* wall (seat 2), so the near wall's overhanging tip is the
 * last part of the ring to be drawn (untouched through the first 54
 * draws) and stands full when the user's peng lands; the seed also
 * deals the user a pair bot 1 holds one of, so `CLAIM_SETUP` applies.
 */
const NEAR_WALL_MELD_INIT = `
globalThis.__MAHJONG_TEST_SEED__ = 36;
globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
`;

/**
 * Four melds (`match-river-zoom-four-melds`): seed 5752 deals the user
 * (dealer, seat 0) two pairs bot 1 holds a third of (3 sou, 2 pin) and
 * two single-shape runs bot 3 — the seat before the user — can complete
 * (2-3 man ← 4 man, 8-9 sou ← 7 sou), with eight tiles all distinct and
 * six others to discard. Bot 1 is scripted to pitch the two pair faces
 * on its first two turns and bot 3 the two run feeds, so the claims
 * land in the order peng, peng, chi, chi: play resumes from the seat
 * after the claimer, so bot 1 moves again straight after each peng and
 * its second turn is the second peng; only then do bots 2 and 3 move,
 * by which time the user holds no pair (nothing an unscripted discard
 * of theirs could offer, and a chi comes from seat 3 alone). Bot 2 is
 * still handed two white dragons the user's hand has no use for. The
 * user is left with one concealed tile before the next draw. The setup
 * re-derives the plan from the dealt state (the same search that chose
 * the seed) rather than hard-coding tiles.
 */
const FOUR_MELDS_INIT = `
globalThis.__MAHJONG_TEST_SEED__ = 5752;
globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 600;
globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__ = true;
`;
const FOUR_MELDS_SETUP = `
(() => {
  const s = globalThis.__MAHJONG_TEST_GET_STATE__();
  if (!s.state || s.you === null) throw new Error('no state');
  const key = (t) => (t.kind === 'suit' ? 's:' + t.suit + ':' + t.rank : 'h:' + t.honor);
  const tileOf = (k) => {
    const [kind, a, b] = k.split(':');
    return kind === 's' ? { kind: 'suit', suit: a, rank: Number(b) } : { kind: 'honor', honor: a };
  };
  const hands = s.state.hands;
  const mine = hands[s.you];
  const counts = new Map();
  for (const t of mine) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
  const bot1 = new Set(hands[1].map(key));
  const bot3 = new Set(hands[3].map(key));
  const has = (suit, r) => counts.get('s:' + suit + ':' + r) ?? 0;
  const pairs = [...counts.entries()].filter(([k, c]) => c === 2 && bot1.has(k)).map(([k]) => k);
  const chis = [];
  for (const suit of ['man', 'pin', 'sou']) {
    for (let r = 1; r <= 8; r++) {
      if (has(suit, r) !== 1 || has(suit, r + 1) !== 1) continue;
      for (const x of [r - 1, r + 2]) {
        if (x < 1 || x > 9 || has(suit, x) > 0 || !bot3.has('s:' + suit + ':' + x)) continue;
        const near = [x - 2, x - 1, x + 1, x + 2].filter((q) => q >= 1 && q <= 9 && has(suit, q) > 0);
        if (near.length === 2) chis.push({ suit, keep: [r, r + 1], x });
      }
    }
  }
  let plan = null;
  for (let i = 0; i < pairs.length && !plan; i++)
    for (let j = i + 1; j < pairs.length && !plan; j++)
      for (let a = 0; a < chis.length && !plan; a++)
        for (let b = a + 1; b < chis.length && !plan; b++) {
          const c1 = chis[a];
          const c2 = chis[b];
          const used = new Set([pairs[i], pairs[j]]);
          let ok = true;
          for (const c of [c1, c2]) for (const r of c.keep) {
            const k = 's:' + c.suit + ':' + r;
            if (used.has(k)) ok = false;
            used.add(k);
          }
          if (!ok || (c1.suit === c2.suit && c1.x === c2.x)) continue;
          if (used.has('s:' + c1.suit + ':' + c1.x) || used.has('s:' + c2.suit + ':' + c2.x)) continue;
          plan = { pairs: [pairs[i], pairs[j]], chis: [c1, c2], used };
        }
  if (!plan) throw new Error('seed 5752: no two pengs + two chis bots 1 / 3 can feed');
  const mineKeys = new Set(mine.map(key));
  const isolated = (t) => {
    if (mineKeys.has(key(t))) return false;
    if (t.kind !== 'suit') return true;
    for (let d = -2; d <= 2; d++) if (mineKeys.has('s:' + t.suit + ':' + (t.rank + d))) return false;
    return true;
  };
  const junk = hands[2].filter(isolated).slice(0, 2);
  if (junk.length < 2) throw new Error('seed 5752: bot 2 has no two isolated tiles to pitch');
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[1] = { discards: plan.pairs.map(tileOf) };
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[2] = { discards: junk };
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[3] = {
    discards: plan.chis.map((c) => ({ kind: 'suit', suit: c.suit, rank: c.x })),
  };
  ${TILE_NAME_JS}
  const avoid = [...plan.used].map((k) => name(tileOf(k)));
  globalThis.__SHOT_TWO_MELDS_AVOID__ = avoid;
  discardAvoiding(avoid);
})();
`;
/** One claim of the four-meld drive: take the offered call, then discard keeping the plan's tiles. */
const FOUR_MELDS_CLAIM = (button) => [
  { waitForClaimButton: button, timeout: 40000 },
  { click: `role=button[name="${button}"]`, timeout: 10000 },
  { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
  { waitMs: 900 },
  { evaluate: TWO_MELDS_DISCARD_KEEP_RUN },
];

/** Seed + scripted bots for a bot's claim on the user's first discard (`botClaimInit`). */
const botClaimInit = (seed) => `
globalThis.__MAHJONG_TEST_SEED__ = ${seed};
globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
globalThis.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 300;
`;
const CLAIM_TOAST_INIT = botClaimInit(9);

/**
 * `match-left-meld`: seed 33 deals the user (dealer) a 4-man that seat 3
 * — the left seat — holds two of; seat 3 is scripted to peng it, so its
 * meld lands at the far end of its row beyond its rack (round-6: the
 * rack's silhouette hid the meld's near end at the seam).
 */
const LEFT_MELD_INIT = `
globalThis.__MAHJONG_TEST_SEED__ = 33;
globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
globalThis.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 300;
`;

/**
 * Bot-claim setup (`match-claim-toast`, `match-far-meld`,
 * `match-left-meld`, `match-left-meld-heel`): find a face the user holds
 * one of and `seat` holds two of, script that seat to peng it (the
 * scripted bots accept a `claims` list to issue when legal) and discard
 * it from the user's hand. The seed must make the user dealer (so their
 * discard comes first) and deal such a pair: 9 for seat 1, 25 for seat
 * 2, 33 / 49 for seat 3 — each with that seat's own wall still standing
 * after the deal.
 */
const botPengSetup = (seat) => `
(() => {
  const s = globalThis.__MAHJONG_TEST_GET_STATE__();
  if (!s.state || s.you === null) throw new Error('no state');
  const key = (t) => (t.kind === 'suit' ? 's:' + t.suit + ':' + t.rank : 'h:' + t.honor);
  const mine = s.state.hands[s.you];
  const botCounts = new Map();
  for (const t of s.state.hands[${seat}]) botCounts.set(key(t), (botCounts.get(key(t)) ?? 0) + 1);
  const target = mine.find((t) => (botCounts.get(key(t)) ?? 0) >= 2);
  if (!target) throw new Error('no bot-peng-able face in the dealt hand');
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__[${seat}] = { claims: [{ kind: 'peng' }] };
  const name = (t) => (t.kind === 'suit' ? t.rank + ' ' + t.suit : ({ E: 'East wind', S: 'South wind', W: 'West wind', N: 'North wind', Z: 'Red dragon', F: 'Green dragon', B: 'White dragon' })[t.honor]);
  const want = name(target);
  const btn = [...document.querySelectorAll('[data-testid="own-hand-tile"]')].find((b) => (b.getAttribute('aria-label') || '').startsWith(want));
  if (!btn) throw new Error('no hit-target for ' + want);
  btn.click();
})();
`;
const BOT_PENG_SETUP = botPengSetup(1);

/**
 * Tenpai claim window (`match-tenpai-claim`): the user is tenpai after
 * the win lesson's hand lost one tile; script the first bot that holds
 * a face the user has two of to discard it (a peng — possibly also the
 * wait, so the strip may offer HU as well) so the claim tray / strip is
 * up while the 聽 badge must still be visible.
 */
const TENPAI_CLAIM_SETUP = `
(() => {
  const s = globalThis.__MAHJONG_TEST_GET_STATE__();
  if (!s.state || s.you === null) throw new Error('no state');
  const key = (t) => (t.kind === 'suit' ? 's:' + t.suit + ':' + t.rank : 'h:' + t.honor);
  const mine = s.state.hands[s.you];
  const counts = new Map();
  for (const t of mine) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
  for (const seat of [1, 2, 3]) {
    const target = s.state.hands[seat].find((t) => (counts.get(key(t)) ?? 0) >= 2);
    if (!target) continue;
    globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { ...(globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ ?? {}), [seat]: { discards: [target] } };
    return;
  }
  throw new Error('no bot holds a face the user can peng');
})();
`;

/** Dismiss the tutorial completion prompt through the store hook. */
const DISMISS_TUTORIAL_PROMPT = `
(() => {
  const t = globalThis.__MAHJONG_TEST_GET_TUTORIAL__?.();
  if (t && typeof t.dismissCompletion === 'function') t.dismissCompletion();
})();
`;

/**
 * Drive the promoted-gang lesson (seed 6755) to the "Promote gang" CTA:
 * intro → discard the last tile (F) → seat 1 throws the third 7p →
 * Peng → discard the last tile (N) → bots play → draw (the fourth 7p).
 * Bots are paced fast; the lesson's own force-pass keeps them quiet.
 */
const PROMOTED_GANG_TO_CTA = [
  { initScript: 'globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 400;' },
  { goto: '/' },
  { waitForText: 'Modern Mahjong' },
  { startTutorial: 'promoted-gang' },
  { waitForOwnHand: true },
  { waitMs: 900 },
  { clickTutorialNext: true },
  { waitMs: 500 },
  { clickLastOwnTile: true },
  { waitFor: '[data-testid="claim-bar"]', timeout: 30000 },
  { waitMs: 400 },
  { click: 'role=button[name="Peng"]', timeout: 10000 },
  { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
  { waitMs: 900 },
  { clickLastOwnTile: true },
  { waitForDrawCue: true },
  { waitMs: 300 },
  { clickTestId: 'wall-draw-next', nth: 0 },
  { waitFor: 'role=button[name="Promote gang"]', timeout: 15000 },
];

const START_SOLO = [
  { goto: '/' },
  { waitForText: 'Modern Mahjong' },
  // Generous click timeouts: the menu's 3D backdrop renders at a few
  // fps on SwiftShader and Playwright's actionability checks wait on
  // animation frames.
  { click: 'role=button[name="Play vs bots"]', timeout: 20000 },
  { waitForText: 'Lobby' },
  { click: 'role=button[name="Start match"]', timeout: 20000 },
  { dismissDice: true },
];

/**
 * Menu settle: the card stagger (`Reveal`, CSS-driven) has finished and,
 * when the 3D backdrop is mounted, its intro tweens have too
 * (`MenuScene` flips `__MAHJONG_MENU_INTRO__` to 'settled'). Under the
 * classic renderer there is no scene, so only the DOM half applies.
 * Waiting on these instead of a fixed sleep means a cold-start stall
 * can't hand the verifier a half-faded frame.
 */
const MENU_INTRO_SETTLED = `(() => {
  if (!document.querySelector('[data-testid="lobby-backdrop-3d"]')) return true;
  return globalThis.__MAHJONG_MENU_INTRO__ === 'settled';
})()`;
const MENU_SETTLED = [
  { waitForSettled: '[data-reveal]' },
  { waitForFunction: MENU_INTRO_SETTLED },
  // One drift step + the canvas fade-in (400 ms) after the intro.
  { waitMs: 450 },
];

/** Scroll the tallest scrollable container (the lobby's ScrollView) to `top` (a JS expression). */
const SCROLL_LOBBY_TO = (top) => `
(() => {
  let best = null;
  for (const el of document.querySelectorAll('*')) {
    if (el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
      if (!best || el.scrollHeight > best.scrollHeight) best = el;
    }
  }
  if (best) best.scrollTop = ${top};
})();
`;
/** …to its end. */
const SCROLL_TO_BOTTOM = SCROLL_LOBBY_TO('best.scrollHeight');

/** Park the pointer near the right edge, mid-height (the menu's parallax listens on `window`). */
const POINTER_TO_RIGHT_EDGE = `
(() => {
  window.dispatchEvent(new PointerEvent('pointermove', {
    clientX: Math.round(window.innerWidth * 0.96), clientY: Math.round(window.innerHeight * 0.5), bubbles: true,
  }));
})();
`;

/** Scroll every scrolled container back to the top (the sheet's ScrollView). */
const SCROLL_TO_TOP = `
(() => {
  for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
})();
`;

/**
 * Tap one skin chip, then the original, let the tint tween settle, and
 * scroll the sheet back up (Playwright scrolls the chips into view).
 * The settle waits for the loop to report idle rather than a fixed
 * sleep: on SwiftShader the preview renders at 1–2 fps, so 900 ms of
 * wall clock could capture the re-tint mid-tween and skew any colour
 * measurement taken from the PNG.
 */
const RETINT_ROUNDTRIP = (away, back) => [
  { clickTestId: away },
  { waitMs: 350 },
  { clickTestId: back },
  { waitMs: 900 },
  { waitForFunction: 'globalThis.__MAHJONG_PERF__?.idle === true', timeout: 12000 },
  { evaluate: SCROLL_TO_TOP },
  { waitMs: 250 },
];

/**
 * Open the ☰ menu (`aria-label="Open menu"` on every shell's chrome) and
 * wait for its last row. `OPEN_MENU_ROW` then taps one row by its
 * accessible name and waits for a string that only the opened sheet
 * renders.
 */
// Retrying open (`clickUntil`): on a loaded desktop run the dice
// overlay can land after `dismissDice` moved on and eat the ☰ tap.
const OPEN_MENU = [{ clickUntil: { click: '[aria-label="Open menu"]', text: 'Leave match' } }];
const OPEN_MENU_ROW = (row, readyText) => [
  ...OPEN_MENU,
  { click: `role=button[name="${row}"]`, timeout: 10000 },
  { waitForText: readyText },
];

/**
 * Scroll the settings sheet so the felt row's label sits at the top and
 * both skin rows are in frame, then let the scroll settle.
 */
const SCROLL_TO_SKINS = [
  {
    // Scroll the sheet's own ScrollView (nearest scrollable ancestor) —
    // `scrollIntoView` may also shift an outer container.
    evaluate: `(() => {
      const chip = document.querySelector('[data-testid="felt-sage"]');
      if (!chip) return;
      let el = chip.parentElement;
      while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
      if (!el) return;
      const label = chip.parentElement?.previousElementSibling ?? chip.parentElement;
      el.scrollTop = label.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 10;
    })()`,
  },
  { waitMs: 450 },
];

/**
 * A sheet / side panel has finished its entrance: no CSS animation is
 * still running on the RN-web modal (bottom sheets slide in over ~300
 * ms, which SwiftShader stretches), and the menu's first row — when
 * present — sits inside the viewport (the desktop side panel slides on
 * a JS-driven transform).
 */
const SHEET_SETTLED = `(() => {
  const running = (el) => typeof el.getAnimations === 'function' && el.getAnimations().some((a) => a.playState === 'running' || a.playState === 'pending');
  for (const d of document.querySelectorAll('[aria-modal="true"]')) {
    let el = d;
    for (let i = 0; i < 4 && el; i++, el = el.parentElement) if (running(el)) return false;
  }
  const row = document.querySelector('[data-testid="open-settings"]');
  if (row) {
    const r = row.getBoundingClientRect();
    if (r.width === 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) return false;
  }
  return true;
})()`;
const SHEET_SETTLED_STEPS = [
  { waitForFunction: SHEET_SETTLED, timeout: 15000 },
  { waitMs: 300 },
  // Two animation frames after the settle so the compositor has
  // committed the sheet before the capture — under a starved
  // SwiftShader main thread a screenshot can otherwise return the frame
  // from before the DOM changed (menu still open, no sheet).
  { evaluate: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))' },
];

// Coach-card CTA press that waits for the card first: the opening card
// holds for the camera rig (≤ 3.5 s) on top of a software rasteriser's
// first paint, and a bare `clickTutorialNext` (8 s) timed out on a loaded
// host before the card had even mounted.
const TUTORIAL_NEXT = [
  { waitFor: '[data-testid="tutorial-next"]', timeout: 40000 },
  { clickTutorialNext: true },
];
/** The coach card has passed its reveal gate (final geometry) and its
 *  200 ms entrance fade is over — the overlay holds the card at opacity
 *  0 until its measurements, the chrome scans and the hand have settled,
 *  which on SwiftShader can take a few seconds. */
const TUTORIAL_CARD_SHOWN = [
  {
    waitForFunction: 'globalThis.__MAHJONG_TEST_TUTORIAL_LAYOUT__?.revealed === true',
    timeout: 30000,
  },
  { waitMs: 500 },
];
/** Engine state via the test hatch (the zustand store's `state`). */
const ENGINE = 'globalThis.__MAHJONG_TEST_GET_STATE__?.()?.state';

/**
 * Seed the replay library deterministically: two headless fixture
 * matches (`src/replay/fixture.ts`, installed on the `/replays` routes
 * as `__MAHJONG_TEST_REPLAY_FIXTURE__`) — seed 5 played an hour ago and
 * seed 11 three days back, so the list shows two date groups. Runs on
 * the library page so the hatch exists; the next `goto` re-reads storage.
 */
const SEED_REPLAYS = [
  { goto: '/replays' },
  { waitForText: 'Replays' },
  {
    evaluate: `(() => {
      const build = globalThis.__MAHJONG_TEST_REPLAY_FIXTURE__;
      if (!build) throw new Error('replay fixture hatch missing');
      build({ seed: 5, hands: 2 });
      build({ seed: 11, hands: 1, startedAt: Date.now() - 3 * 86400000 });
    })()`,
  },
];
/**
 * The replay player is up: under the 3D renderer its canvas has drawn
 * and the loading veil is gone; under classic the paper player's root
 * is enough (both roots carry `data-testid="replay-player"`).
 */
const REPLAY_READY = `(() => {
  const root = document.querySelector('[data-testid="replay-player"]');
  if (!root) return false;
  if (root.dataset.theme !== 'glass') return true;
  return !!document.querySelector('[data-testid="replay-table-3d"] canvas') && !document.querySelector('[data-testid="scene-veil"]');
})()`;
/** Open the seed-5 fixture in the player (`query` e.g. '?frame=100'). */
const OPEN_REPLAY = (query) => [
  { goto: `/replays/replay-fixture-5${query}` },
  { waitFor: '[data-testid="replay-player"]', timeout: 30000 },
  { waitForFunction: REPLAY_READY, timeout: 30000 },
];
/** Every tile of the frame has landed (the 3D table's debug seam; trivially true under classic). */
const REPLAY_SETTLED = [
  {
    waitForFunction:
      '(() => { const d = globalThis.__MAHJONG_REPLAY_3D_DEBUG__; return !d || d()?.flights === 0; })()',
    timeout: 20000,
  },
  { waitMs: 400 },
];

export const STATES = {
  // ── Menu ─────────────────────────────────────────────────────────────
  menu: {
    owner: 'menu',
    steps: [{ goto: '/' }, { waitForText: 'Modern Mahjong' }, ...MENU_SETTLED],
  },
  'menu-tutorials': {
    owner: 'menu',
    // Phone: the Tutorial row expands into the lesson rail (portrait)
    // or a glass sheet (landscape). Desktop / tablet: the lesson grid
    // is always visible, the click is a no-op. Settle first so the tap
    // doesn't scroll a still-moving row into view.
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      ...MENU_SETTLED,
      { click: '[data-testid="mode-tutorial"]' },
      { waitFor: '[data-testid="lesson-basics"]' },
      { waitForSettled: '[data-reveal]' },
      { waitMs: 500 },
    ],
  },
  'menu-scrolled': {
    owner: 'menu',
    // Phone lobby scrolled to its end: the secondary rows and the
    // credits footer sit on the void gradient (round-1 feedback: a
    // cream band under the cards once the URL bar had retracted).
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      ...MENU_SETTLED,
      { evaluate: SCROLL_TO_BOTTOM },
      { waitMs: 500 },
    ],
  },
  'menu-scrolled-mid': {
    owner: 'menu',
    // Phone lobby scrolled 120 px: the hero rack, which is ScrollView
    // content in its own canvas, has gone up with the title and passes
    // under the sticky app bar (round-3 feedback: the rack jittering
    // against the title while a fixed canvas chased scroll events).
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      ...MENU_SETTLED,
      { evaluate: SCROLL_LOBBY_TO('120') },
      { waitMs: 300 },
    ],
  },
  'menu-urlbar': {
    owner: 'menu',
    // Android Chrome's URL bar retracting on scroll: the viewport grows
    // by ~100 px *after* load without a reload. Every newly exposed
    // pixel along the bottom must be void, and the rack re-fits the
    // re-measured hero band without leaving the title's clearance.
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      ...MENU_SETTLED,
      { resizeViewport: { grow: 100 } },
      { waitMs: 700 },
      { evaluate: SCROLL_TO_BOTTOM },
      { waitMs: 500 },
    ],
  },
  'menu-parallax': {
    owner: 'menu',
    // Desktop pointer parallax: the mouse parked at the right edge, the
    // rack and the field settled on their offset (round-4 feedback: the
    // menu swung with the mouse; it now drifts at 40 % of that and
    // trails the pointer over ~0.4 s).
    viewport: 'desktop',
    steps: [
      // `auto` resolves to a tier without parallax on a software
      // rasteriser; pin `high` so the pointer actually moves the scene.
      { setSettings: { quality: 'high' } },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      ...MENU_SETTLED,
      { evaluate: POINTER_TO_RIGHT_EDGE },
      // The pointer smoother runs on the loop's dt (clamped to 0.1 s a
      // frame), so on a 2 fps software rasteriser its 0.42 s time
      // constant needs several seconds of wall clock to settle.
      { waitMs: 6000 },
    ],
  },
  'menu-reduced-motion': {
    owner: 'menu',
    // `animations: false` → no intro, no drift, no parallax: the loop
    // must report idle (0 renders/s) once the first frame has painted.
    steps: [
      { setSettings: { animations: false } },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      ...MENU_SETTLED,
      { waitMs: 800 },
    ],
    optional: true,
  },
  'replay-library': {
    owner: 'menu',
    // Themed like the lobby; the only scene is the empty state's 3D
    // shelf (`ReplayShelf3D`, seven tiles, one draw call) — a fresh
    // context always has zero replays, so the menu budget applies.
    steps: [
      { goto: '/replays' },
      { waitForText: 'Replays' },
      { waitForSettled: '[data-reveal]' },
      { waitFor: '[data-testid="replay-shelf-3d"] canvas', timeout: 15000 },
      // The shelf's drop-in has landed (its debug seam, not a wall-clock
      // wait — SwiftShader's frame rate made 900 ms catch it mid-drop).
      {
        waitForFunction: 'globalThis.__MAHJONG_SHELF_DEBUG__?.settled === true',
        timeout: 20000,
      },
      { waitMs: 450 },
    ],
  },
  'replay-import': {
    owner: 'replay',
    scene: false,
    // The glass import sheet over a filled library.
    steps: [
      ...SEED_REPLAYS,
      { goto: '/replays' },
      { waitForText: 'Replays' },
      { waitForSettled: '[data-reveal]' },
      { click: 'role=button[name="Import replays"]' },
      { waitForText: 'Paste a JSON-encoded replay' },
      ...SHEET_SETTLED_STEPS,
    ],
    optional: true,
  },
  'replay-library-filled': {
    owner: 'replay',
    scene: false,
    // Two saved matches (today + this week) as glass rows — no scene:
    // the 3D shelf only draws on the empty state.
    steps: [
      ...SEED_REPLAYS,
      { goto: '/replays' },
      { waitForText: 'Replays' },
      { waitForSettled: '[data-reveal]' },
      { waitMs: 500 },
    ],
  },

  // ── Replay player (the match's TableScene fed a recorded frame) ─────
  'replay-player': {
    owner: 'replay',
    // Frame 1: the waiting table before the first deal.
    steps: [...SEED_REPLAYS, ...OPEN_REPLAY(''), ...REPLAY_SETTLED],
  },
  'replay-player-mid': {
    owner: 'replay',
    // Late in hand 1 — a full river and seven exposed melds
    // (`FIXTURE_MID_FRAME` in `src/replay/fixture.ts`, 1-based here).
    steps: [...SEED_REPLAYS, ...OPEN_REPLAY('?frame=100'), ...REPLAY_SETTLED],
  },
  'replay-player-end': {
    owner: 'replay',
    // The last frame: hand 2's result, every hand laid face-up.
    steps: [...SEED_REPLAYS, ...OPEN_REPLAY('?frame=end'), ...REPLAY_SETTLED],
  },
  'replay-player-pov': {
    owner: 'replay',
    // Point of view switched to the far seat (西): the camera sits
    // behind seat 2 and only its hand faces the viewer.
    steps: [
      ...SEED_REPLAYS,
      ...OPEN_REPLAY('?frame=100'),
      ...REPLAY_SETTLED,
      { click: 'role=button[name="POV W"]', timeout: 10000 },
      ...REPLAY_SETTLED,
    ],
    optional: true,
  },

  // ── Settings ─────────────────────────────────────────────────────────
  settings: {
    owner: 'settings',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { openSettings: true },
      { waitForPerf: true },
      // Round-trip a skin so the perf snapshot holds steady-state frames
      // from the live re-tint (the preview otherwise idles after its one
      // warm-up frame); the final look is the default sage / blue.
      ...RETINT_ROUNDTRIP('felt-jade', 'felt-sage'),
    ],
  },
  'settings-jade-plum': {
    owner: 'settings',
    steps: [
      { setSettings: { felt: 'jade', tileBack: 'plum' } },
      ...START_SOLO,
      { waitForOwnHand: true },
      { openSettings: true },
      { waitForPerf: true },
      ...RETINT_ROUNDTRIP('tileback-blue', 'tileback-plum'),
    ],
  },
  // Letterbox preview (~3.8:1 canvas) — pinned to phone landscape so the
  // rail framing is checked every round regardless of the CLI viewport.
  'settings-landscape': {
    owner: 'settings',
    viewport: 'phone-landscape',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { openSettings: true },
      { waitForPerf: true },
      ...RETINT_ROUNDTRIP('felt-jade', 'felt-sage'),
    ],
  },

  // Skin chips scrolled into view: every felt / tile-back label must sit
  // inside its pill at the CLI viewport (round-1 feedback: "Cream" popped
  // out of the pill on phones).
  'settings-skins': {
    owner: 'settings',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { openSettings: true },
      { waitForPerf: true },
      ...SCROLL_TO_SKINS,
    ],
  },
  // Narrow phone (360 × 640, dpr 3): the same chips at the tightest
  // width the app supports — the row re-grids instead of squeezing.
  'settings-phone-small': {
    owner: 'settings',
    viewport: { width: 360, height: 640, dpr: 3, mobile: true },
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { openSettings: true },
      { waitForPerf: true },
      ...SCROLL_TO_SKINS,
    ],
  },

  // ── In-match sheets (glass under the 3D renderer) ────────────────────
  'match-menu': {
    owner: 'settings',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      ...OPEN_MENU,
      ...SHEET_SETTLED_STEPS,
      { waitForPerf: true },
    ],
  },
  'match-tile-reference': {
    owner: 'settings',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      ...OPEN_MENU_ROW('Tile reference', 'Characters'),
      ...SHEET_SETTLED_STEPS,
      { waitForPerf: true },
    ],
  },
  'match-game-log': {
    owner: 'settings',
    // A few turns in so the log carries draws, discards and a claim
    // window or two — an empty log is only the placeholder line.
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { playTurns: 3 },
      ...OPEN_MENU_ROW('Game log', 'Last actions'),
      ...SHEET_SETTLED_STEPS,
      { waitForPerf: true },
    ],
  },
  'match-scoring-rules': {
    owner: 'settings',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      ...OPEN_MENU_ROW('Scoring rules', 'How you won'),
      ...SHEET_SETTLED_STEPS,
      { waitForPerf: true },
    ],
  },
  'match-players': {
    owner: 'settings',
    // The status pill (top-left chrome) opens the roster.
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { click: '[aria-label="Open players panel"]', timeout: 20000 },
      { waitForText: 'FAAN' },
      ...SHEET_SETTLED_STEPS,
      { waitForPerf: true },
    ],
  },
  'match-result-breakdown': {
    owner: 'settings',
    // `match-result` (scoring lesson, rigged win) → "View breakdown".
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'scoring-intro' },
      { waitForOwnHand: true },
      { waitMs: 900 },
      { clickTutorialNext: true },
      { waitFor: '[data-testid="winning-hand"]', timeout: 15000 },
      { waitMs: 800 },
      { click: 'role=button[name="View breakdown"]', timeout: 20000 },
      { waitForText: 'Total' },
      ...SHEET_SETTLED_STEPS,
      { waitForPerf: true },
    ],
  },

  // ── Tutorial ─────────────────────────────────────────────────────────
  'tutorial-basics-0': {
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'basics' },
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-basics-1': {
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'basics' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitMs: 800 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-basics-2': {
    // `own-hand` step — the marquee coach-mark: halo on the hand row,
    // card docked above it with the pointer notch.
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'basics' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitMs: 500 },
      ...TUTORIAL_NEXT,
      { waitMs: 900 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-basics-4': {
    // `watch-bots` step: the shared discard pool is the target. The user's
    // first discard lands, then the bots start filling the pool — on the
    // 3D table the ring follows the projected river rect and every
    // discarded tile carries the gold spotlight. Bots are paced to 5 s
    // and the shot waits for the first bot discard, so the third (which
    // completes the step and swaps the card) lands well after the shot,
    // perf wait included — a shot taken during that swap catches the
    // next card mid fade-in on SwiftShader.
    owner: 'tutorial',
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 5000;' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'basics' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitMs: 400 },
      ...TUTORIAL_NEXT,
      { waitMs: 400 },
      ...TUTORIAL_NEXT,
      { waitForOwnHand: true },
      { waitMs: 600 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      // Shoot once the first bot discard is in the pool (the ring has
      // something to follow); the second lands 5 s later and the third —
      // which swaps the card — 10 s later, past the perf wait.
      { waitForFunction: `(${ENGINE}?.discardOrder?.length ?? 0) >= 2`, timeout: 20000 },
      { waitMs: 900 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-drawn-game-2': {
    // `watch` step of `drawn-game`: the wall-draw cue is the target while
    // the bots drain the last tiles. The 3D table registers the DOM cue
    // only on the user's own draw, so this checks the world-space half —
    // the next wall tile glows gold — and the card's fallback.
    owner: 'tutorial',
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 9000;' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'drawn-game' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitForOwnHand: true },
      { waitMs: 600 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      // The wall holds two tiles; the first bot draws one at once and
      // its paced discard hands the last tile on 9 s later — shoot once
      // that draw has landed (flight + bounce ≈ 1.2 s, plus the ring
      // easing onto the remaining tile — a 1.3 s wait once caught the
      // ring mid-flight on a loaded host), inside the window.
      { waitForFunction: `(${ENGINE}?.wall?.length ?? 2) === 1`, timeout: 20000 },
      { waitMs: 2400 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-drawn-game-2-draw-flight': {
    // Same step, caught mid-arc: the first bot's draw stretched 50× (the
    // choreography's slow-motion seam) so the frame shows the tile
    // between the wall and the hidden hand under the tutorial veil. It
    // must read as a flat, back-up tile in transit — not a half-turned
    // slab — since the veil only dims, it does not hide motion.
    owner: 'tutorial',
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 30000;' },
      { initScript: 'globalThis.__MAHJONG_TEST_MOTION_SLOWMO__ = 50;' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'drawn-game' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitForOwnHand: true },
      { waitMs: 600 },
      { waitForPerf: true },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitForFunction: `(${ENGINE}?.wall?.length ?? 2) === 1`, timeout: 20000 },
      // 340 ms × 50 = 17.0 s of flight: the frame lands ~24 % in even
      // after the verifier's own perf wait.
      { waitMs: 4000 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-drawn-game-2-discard-flight': {
    // …and the first bot's discard mid-arc (same slow-motion seam): the
    // tile must already be face-up on its way to the river.
    owner: 'tutorial',
    steps: [
      // 12 s pace: the second bot's discard (which empties the wall and
      // ends the hand under the result panel) lands 24 s in, after the
      // shot; the first lands at 12 s.
      { initScript: 'globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 12000;' },
      { initScript: 'globalThis.__MAHJONG_TEST_MOTION_SLOWMO__ = 49;' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'drawn-game' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitForOwnHand: true },
      { waitMs: 600 },
      { waitForPerf: true },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitForFunction: `(${ENGINE}?.discardOrder?.length ?? 0) >= 2`, timeout: 30000 },
      // 320 ms × 49 = 15.7 s of flight: the frame lands ~26 % in even
      // after the verifier's own perf wait.
      { waitMs: 4000 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-drawn-game-3': {
    // `complete` step of `drawn-game` (no target): the wall has run out
    // and the Drawn game result panel is up. The lesson-complete card
    // must keep off the panel — beside it on landscape / desktop, where
    // the panel leaves a free column — instead of sitting over its
    // rules row and NEXT DEALER line.
    owner: 'tutorial',
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 300;' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'drawn-game' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitForOwnHand: true },
      { waitMs: 600 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitForText: 'Lesson complete!', timeout: 25000 },
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-scoring-0': {
    // Intro caption of `scoring-intro` (no target): the centred card must
    // stay horizontally centred and clear of the hand row / toggles.
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'scoring-intro' },
      { waitForOwnHand: true },
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-scoring-1': {
    // First staged example of `scoring-intro`: the result panel is the
    // target, so the card side-docks (desktop / landscape) or overlaps
    // the panel's bottom edge (portrait phone).
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'scoring-intro' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-claims-0': {
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'claims' },
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-ron-0': {
    // Intro caption of `ron` (no target) — the longest opening body in
    // the curriculum (five lines at phone width). The centred card must
    // show it whole on a phone, or at least four lines plus the
    // overflow cue on the shortest ones, instead of two lines and a
    // scroll (round-3 feedback).
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'ron' },
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-claims-3': {
    // `claim` step of `claims`: the claim window is open on seat 3's
    // scripted chi-completion discard and the coach-mark ring must hug
    // the CHI / PASS strip. The lesson's passive bots pass every other
    // window (the force-pass seam keeps a coin-flip peng from hijacking
    // the turn order), so the strip is the only actionable HUD.
    owner: 'tutorial',
    steps: [
      { initScript: 'globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__ = true;' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'claims' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitForOwnHand: true },
      { waitMs: 600 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitForText: 'Claim the chi!', timeout: 20000 },
      { waitMs: 900 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-win-1': {
    // `declare` step of `win`: the dealt hand is already complete, so
    // the gold "Declare win (tsumo)" CTA is the target from the first
    // turn and the ring must hug that button, not its flex parent.
    owner: 'tutorial',
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'win' },
      { waitMs: 800 },
      ...TUTORIAL_NEXT,
      { waitForOwnHand: true },
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },

  // ── In-game ──────────────────────────────────────────────────────────
  'match-dice': {
    owner: 'table',
    // The opening-rolls modal as every match opens with it: START_SOLO
    // minus the dismiss tap, so the shot shows the glass dice panel over
    // the freshly dealt table.
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_HOLD_DICE__ = true;' },
      ...START_SOLO.filter((s) => !s.dismissDice),
      { waitForText: 'Tap anywhere to dismiss', timeout: 20000 },
      { waitFor: '[data-testid="table-3d-scene"]', timeout: 20000 },
      { waitMs: 1400 },
    ],
  },
  'match-dealt': {
    owner: 'table',
    steps: [...START_SOLO, { waitForOwnHand: true }, { waitMs: 1500 }],
  },
  'match-my-turn': {
    owner: 'table',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1200 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitForDrawCue: true },
      { waitMs: 500 },
    ],
  },
  'match-discard-hint': {
    owner: 'table',
    // Discard hint on: the dealer's first discard turn frames the
    // bot-recommended tile in gold — scene geometry riding the tile's
    // pose (`TableScene.hintFrame`), lifted a hair, so it hugs the
    // printed face from every camera. The testid is a zero-visual marker.
    steps: [
      { setSettings: { discardHint: true } },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitFor: '[data-testid="hand-tile-recommended"]', timeout: 15000 },
      { waitMs: 900 },
    ],
  },
  'match-mid-hand': {
    owner: 'table',
    steps: [...START_SOLO, { waitForOwnHand: true }, { playTurns: 6 }, { waitMs: 600 }],
  },
  'match-manual-drag': {
    owner: 'table',
    // Manual sort, mid-drag: the first hand tile is pressed and carried
    // to the fourth slot (a little above the row) and the pointer is
    // still down when the frame is taken, so the shot shows the lifted
    // tile under the pointer and the other tiles re-flowed into the
    // gap. Portrait: slot 3 is on the back row with slot 0, so the
    // drag stays in-row there too.
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1200 },
      { click: 'role=button[name="Sort by Manual"]' },
      { waitMs: 400 },
      { dragTestId: 'own-hand-tile', from: 0, to: 3, dy: -14, hold: true },
      { waitMs: 700 },
      { waitForPerf: true },
    ],
  },
  'match-late-hand': {
    owner: 'table',
    // Twelve of the user's turns in: every river holds two rows
    // (pinwheel, no corner collisions), the walls are drawn down to the
    // break, and on desktop / landscape the footer claim strip and the
    // chrome-row toasts must still sit clear of the user's own river.
    // The bots pass every claim window (the tutorial's force-pass seam)
    // so nobody melds or wins before the twelfth turn on any seed.
    steps: [
      {
        initScript:
          'globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} }; globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__ = true;',
      },
      ...START_SOLO,
      { waitForOwnHand: true },
      { playTurns: 12 },
      { waitMs: 600 },
    ],
  },
  'match-discard-flight': {
    owner: 'table',
    // Motion still: the user's first discard caught mid-arc. Flights are
    // stretched 13× through the test seam (dispense untouched), bots are
    // paced out of the frame, and the shot lands ~0.22 of the way along
    // the 320 ms arc (≈ 70 ms at real speed): tile in the air with its
    // spin, the gold latest-discard pulse already on it, its shadow on
    // the felt, and the gap it left in the hand row closing behind it.
    steps: [
      {
        initScript:
          'globalThis.__MAHJONG_TEST_MOTION_SLOWMO__ = 13; globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 8000;',
      },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1500 },
      { clickTestId: 'own-hand-tile', nth: 3 },
      { waitMs: 900 },
    ],
  },
  'match-claim': {
    owner: 'table',
    steps: [
      { initScript: CLAIM_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: CLAIM_SETUP },
      { waitFor: '[data-testid="claim-bar"]', timeout: 20000 },
      { waitMs: 700 },
    ],
  },
  'match-claim-toast-flash': {
    owner: 'table',
    // A bot's claim announcement (glass toast) fired through the store
    // once the deal has settled — deterministic where `match-claim`'s
    // incidental bot claims are not. Portrait short phones host it in
    // the seat strip's row (`data-toast-slot="strip"`), the tall phone
    // and the wide viewports in their rail / chrome slots.
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      {
        evaluate:
          "globalThis.__MAHJONG_TEST_GET_STATE__().flashClaimAnnouncement({ seat: 1, kind: 'chi' })",
      },
      { waitForText: 'CHI' },
      { waitMs: 700 },
    ],
  },
  'match-result': {
    owner: 'table',
    // Step 0 of the scoring lesson is an intro caption; the first
    // "Got it" stages `phase: 'resolved'` with a rigged winning hand,
    // so the shot shows the reveal + result panel.
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'scoring-intro' },
      { waitForOwnHand: true },
      { waitMs: 900 },
      { clickTutorialNext: true },
      { waitFor: '[data-testid="winning-hand"]', timeout: 15000 },
      { waitMs: 1400 },
    ],
  },
  'match-dealt-dead-left': {
    owner: 'table',
    // Seed 33 rolls dealer 0 with an 8 break, so the whole dead wall
    // (7 stacks) stands on the *left* wall (seat 3) from the user's
    // seat: the dead stacks must read as a darker-backed segment of the
    // same set beside the left rack — no inlay band, no line on the felt.
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_SEED__ = 33;' },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1500 },
    ],
  },
  'match-own-meld': {
    owner: 'table',
    // The user's peng landed (CLAIM_SETUP + a tap on the gold Peng
    // button): their meld stands upright in the hand row, faces to the
    // camera, all three tiles on one aligned line (no claimed-tile
    // step); the turn chip under the hand reads DISCARD.
    steps: [
      { initScript: CLAIM_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: CLAIM_SETUP },
      { waitFor: '[data-testid="claim-bar"]', timeout: 20000 },
      { click: 'role=button[name="Peng"]', timeout: 10000 },
      { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
      { waitMs: 1400 },
    ],
  },
  'match-own-meld-near-wall': {
    owner: 'table',
    // The user's peng with the near wall's overhanging tip still up
    // (`NEAR_WALL_MELD_INIT`). Portrait: the held hand's 1.3× felt melds
    // lie right-aligned in front of that tip (`OWN_MELD_Z_HELD`), the
    // round-4 residual `match-two-melds` could not show because its
    // near wall is drawn down by then; landscape / desktop: the standing
    // meld in the hand row beside the same tip.
    steps: [
      { initScript: NEAR_WALL_MELD_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: CLAIM_SETUP },
      { waitFor: '[data-testid="claim-bar"]', timeout: 20000 },
      { click: 'role=button[name="Peng"]', timeout: 10000 },
      { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
      { waitMs: 1400 },
    ],
  },
  'match-two-melds': {
    owner: 'table',
    // Peng (from bot 1) + chi (from bot 3) landed and the next tile has
    // been drawn: 7 concealed tiles + the drawn one. On phone portrait
    // the held hand splits them 4 + 4 (the split is decided from the
    // hand *with* the drawn slot reserved, so it does not flip between
    // one and two rows every draw / discard) and every tile stays inside
    // the viewport; on desktop / landscape both melds stand as aligned
    // rows in the hand row (no tile stepped out of line).
    steps: [
      { initScript: TWO_MELDS_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: TWO_MELDS_SETUP },
      { waitFor: '[data-testid="claim-bar"]', timeout: 20000 },
      { click: 'role=button[name="Peng"]', timeout: 10000 },
      { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
      { waitMs: 900 },
      { evaluate: TWO_MELDS_DISCARD_KEEP_RUN },
      { waitForClaimButton: 'Chi', timeout: 40000 },
      { click: 'role=button[name="Chi"]', timeout: 10000 },
      { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
      { waitMs: 900 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitForDrawCue: true, timeout: 40000 },
      { clickTestId: 'wall-draw-next' },
      { waitMs: 1600 },
    ],
  },
  'match-far-meld': {
    owner: 'table',
    // The far seat's exposed meld: seed 25 deals the user (dealer) a face
    // seat 2 holds two of; seat 2 pengs the user's first discard. On
    // landscape the meld stands on the far rail (`farMeldsOnRail`) under
    // the chrome row — round-6 measured its tops inside the row of pills;
    // the 27° preset keeps them ≥ 8 px under it. The far wall stands
    // whole for this seed.
    steps: [
      { initScript: botClaimInit(25) },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: botPengSetup(2) },
      { waitFor: '[data-testid="claim-toast-glyph"]', timeout: 20000 },
      { waitMs: 1400 },
    ],
  },
  'match-left-meld-heel': {
    owner: 'table',
    // The left seat's exposed meld (seed 49: seat 3 holds two of a face
    // the user (dealer) was dealt; the left wall stands whole): lies flat at the
    // row's far end beside the left wall's heel half. On landscape the
    // side walls step in (`SIDE_WALL_IN_LOW`) so the wall's two-high
    // silhouette ends inside the meld's inner edge — the right seat's
    // counterpart is `match-claim-toast`.
    steps: [
      { initScript: botClaimInit(49) },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: botPengSetup(3) },
      { waitFor: '[data-testid="claim-toast-glyph"]', timeout: 20000 },
      { waitMs: 1400 },
    ],
  },
  'match-claim-toast': {
    owner: 'table',
    // A bot's peng: seed 9 deals the user (dealer) a 2-man that seat 1
    // holds two of; seat 1 is scripted to peng the user's first discard
    // (the setup below picks that face), so the glass claim toast — 碰
    // PENG, "<name> called" — is up when the shot lands.
    steps: [
      { initScript: CLAIM_TOAST_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: BOT_PENG_SETUP },
      { waitFor: '[data-testid="claim-toast-glyph"]', timeout: 20000 },
      { waitMs: 500 },
    ],
  },
  'match-left-meld': {
    owner: 'table',
    // The left seat's peng (seed 33, seat 3 scripted — `LEFT_MELD_INIT`):
    // its meld lies at the far end of its row, beyond its rack from the
    // camera, a camera-sized seam past it (`layout.sideMeldGapFor`). Seat
    // 3 discards next and play returns to the user, so the table holds;
    // the toast has cleared by the time the shot lands.
    steps: [
      { initScript: LEFT_MELD_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: botPengSetup(3) },
      { waitFor: '[data-testid="claim-toast-glyph"]', timeout: 20000 },
      { waitMs: 3200 },
      { waitForPerf: true },
    ],
  },
  'match-win-celebration': {
    owner: 'table',
    // The `win` lesson deals a complete hand; declaring tsumo resolves
    // the hand and the glass result card lands with the gold 和 stamp
    // (the 3D renderer's celebration — the classic cream card is gated
    // off under it). The stamp animates in; `mj-hud-fade` runs 200 ms.
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'win' },
      { waitForOwnHand: true },
      { waitMs: 900 },
      { clickTutorialNext: true },
      { click: 'role=button[name=/Declare win/]', timeout: 15000 },
      { waitFor: '[data-testid="win-stamp"]', timeout: 15000 },
      // Finish the lesson (Done → completion prompt, dismissed through
      // the tutorial store hook) so the card is not under the caption.
      { waitMs: 400 },
      { clickTutorialNext: true },
      { waitMs: 400 },
      { evaluate: DISMISS_TUTORIAL_PROMPT },
      { waitMs: 900 },
    ],
  },
  'match-tenpai': {
    owner: 'table',
    // Tenpai (聽牌): the `win` lesson deals a complete hand; skipping the
    // lesson and discarding one tile leaves the user waiting. The glass
    // 聽 badge must sit clear of the hand row on every viewport —
    // desktop: the footer's left column; landscape: the footer's centre
    // strip; portrait: the action tray.
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'win' },
      { waitForOwnHand: true },
      { waitMs: 700 },
      { click: 'role=button[name="Skip lesson"]', timeout: 10000 },
      { waitMs: 500 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitFor: '[data-testid="ready-hand-badge"]', timeout: 15000 },
      { waitMs: 900 },
    ],
  },
  'match-tenpai-claim': {
    owner: 'table',
    // Tenpai *and* offered a claim: the claim strip owns the desktop
    // centre slot / portrait tray, and the 聽 badge must still show —
    // desktop keeps it in the footer's left column, portrait swaps it in
    // for the sort control in the footer row.
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'win' },
      { waitForOwnHand: true },
      { waitMs: 700 },
      { click: 'role=button[name="Skip lesson"]', timeout: 10000 },
      { waitMs: 500 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitFor: '[data-testid="ready-hand-badge"]', timeout: 15000 },
      { evaluate: TENPAI_CLAIM_SETUP },
      { waitFor: '[data-testid="claim-bar"]', timeout: 20000 },
      { waitMs: 700 },
    ],
  },
  'match-shuffle': {
    owner: 'table',
    // Mid-shuffle frame between hands: the `win` lesson's hand resolves
    // (tsumo), then "Start next hand" starts a fresh seed. Under the 3D
    // renderer the between-hand ceremony is the table's own slow
    // dispense plus the glass 洗牌 pill — no cream scrim, no token ring.
    // The lesson card is dismissed first (Done → completion prompt →
    // dismissed through the tutorial store hook) so the frame shows the
    // table, not the tutorial.
    steps: [
      // The ceremony is stretched to 12 s so the frame lands inside it
      // (the verifier's perf wait alone can outlast the app's 1.7 s).
      { initScript: 'globalThis.__MAHJONG_TEST_SHUFFLE_MS__ = 12000;' },
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { startTutorial: 'win' },
      { waitForOwnHand: true },
      { waitMs: 900 },
      { clickTutorialNext: true },
      { click: 'role=button[name=/Declare win/]', timeout: 15000 },
      { waitFor: '[data-testid="win-stamp"]', timeout: 15000 },
      { waitMs: 600 },
      { clickTutorialNext: true },
      { waitMs: 500 },
      { evaluate: DISMISS_TUTORIAL_PROMPT },
      { waitMs: 300 },
      { click: 'role=button[name="Start next hand"]', timeout: 10000 },
      { waitFor: '[data-testid="shuffle-pill"]', timeout: 10000 },
      { waitMs: 1200 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-promoted-gang-before': {
    owner: 'table',
    // The promoted-gang lesson at the moment before the promotion: the
    // user has peng'd 7p, drawn the fourth 7p and the "Promote gang" CTA
    // is up. Paired with `-after` to check the replacement draw leaves
    // the dead wall's break end and lands in the hand. The settle is
    // long: the coach-mark ring tweens from the previous step's target
    // (the drawn stack) to the CTA on requestAnimationFrame, and at
    // SwiftShader's 1–2 fps that takes seconds, not 300 ms.
    steps: [...PROMOTED_GANG_TO_CTA, { waitMs: 2500 }],
  },
  'tutorial-promoted-gang-after': {
    owner: 'table',
    steps: [
      ...PROMOTED_GANG_TO_CTA,
      { waitMs: 400 },
      { click: 'role=button[name="Promote gang"]', timeout: 10000 },
      { waitMs: 1600 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'tutorial-promoted-gang-flight': {
    owner: 'table',
    // Same, caught mid-flight (draw flights stretched 13×): the tile in
    // the air is the one leaving the dead wall's far end.
    steps: [
      { initScript: 'globalThis.__MAHJONG_TEST_MOTION_SLOWMO__ = 13;' },
      ...PROMOTED_GANG_TO_CTA,
      { waitMs: 400 },
      { click: 'role=button[name="Promote gang"]', timeout: 10000 },
      { waitMs: 1500 },
      ...TUTORIAL_CARD_SHOWN,
    ],
  },
  'match-lobby': {
    owner: 'table',
    // The glass waiting room sits over the waiting table (walls built,
    // `LobbyTableBackdrop`) — the in-game budget applies.
    steps: [
      { goto: '/' },
      { waitForText: 'Modern Mahjong' },
      { click: 'role=button[name="Play vs bots"]', timeout: 20000 },
      { waitForText: 'Lobby' },
      { waitFor: '[data-testid="lobby-table-3d"]', timeout: 20000 },
      { waitMs: 1500 },
    ],
  },
  'match-river-zoom': {
    owner: 'table',
    // Phone portrait: tapping the discards eases the camera into an 84°
    // plan view of the four rivers (round-FB4: "more top-down close-up"),
    // framed between the zoom header and the held hand — the tight
    // river-block frame on the tall phone (~33 px tiles), backed off on a
    // phone in a browser until the near river clears the hand (~25 px at
    // 412×700, ~20 at 360×640); no wall and no side seat is laid out
    // while zoomed. The ✕ in the chrome row brings the full table back.
    // The region is inert on desktop (its rivers already read at 38–40
    // px), so the recipe pins the phone viewport rather than producing
    // duplicate mid-hand evidence; the landscape variant is
    // `match-river-zoom-landscape`, the own-draw moment `match-river-zoom-draw`.
    viewport: 'phone',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { playTurns: 6 },
      { waitMs: 400 },
      // JS click so the step is a no-op where the region is inert.
      {
        evaluate: `document.querySelector('[data-testid="shared-discards-region"]')?.click()`,
      },
      { waitForCameraSettled: true },
      { waitMs: 400 },
    ],
  },
  'match-river-zoom-draw': {
    owner: 'table',
    // Phone portrait, zoomed at the user's draw cue: the plan view lays
    // out no wall, so the action tray's turn row carries the gold Draw
    // pill (`wall-draw-next`) beside the turn chip; the toast slot is the
    // felt under the block on the tall phone and the header on short ones.
    // Three turns, not six: the rivers have discards by then and the hand
    // is less likely to have ended on a bot's call before the cue comes.
    viewport: 'phone',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { playTurns: 3 },
      { waitForDrawCue: true },
      { waitMs: 400 },
      { evaluate: `document.querySelector('[data-testid="shared-discards-region"]')?.click()` },
      { waitFor: '[data-testid="action-tray"] [data-testid="wall-draw-next"]', timeout: 10000 },
      { waitForCameraSettled: true },
      { waitMs: 400 },
    ],
  },
  'match-river-zoom-melds': {
    owner: 'table',
    // Phone portrait, zoomed with two melds out (`match-two-melds` + the
    // discards tap): round-FB5 — "when zooming in, the hand tiles hide
    // the peng / chi tiles". The plan view pins the near river's last
    // row above the held hand, so the rack line the held hand's melds
    // lie on (z ≈ 10–11.7) fell under the hand on screen. Zoomed, the
    // melds move to a shelf just past the user's river (`zoomMeldShelf`,
    // 1.3×, right-aligned inside the block) and the frame pins the
    // shelf's near edge above the hand instead — every meld tile between
    // the river block and the hand, none under a hand tile; the toast
    // slot (felt on the tall phone, the header on short ones) never on
    // the shelf. Shot at phone, phone-small and phone-tall.
    viewport: 'phone',
    steps: [
      { initScript: TWO_MELDS_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: TWO_MELDS_SETUP },
      { waitFor: '[data-testid="claim-bar"]', timeout: 20000 },
      { click: 'role=button[name="Peng"]', timeout: 10000 },
      { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
      { waitMs: 900 },
      { evaluate: TWO_MELDS_DISCARD_KEEP_RUN },
      { waitForClaimButton: 'Chi', timeout: 40000 },
      { click: 'role=button[name="Chi"]', timeout: 10000 },
      { waitFor: '[data-testid="claim-bar"]', state: 'hidden', timeout: 10000 },
      { waitMs: 900 },
      { clickTestId: 'own-hand-tile', nth: 0 },
      { waitForDrawCue: true, timeout: 40000 },
      { clickTestId: 'wall-draw-next' },
      { waitMs: 1600 },
      { evaluate: `document.querySelector('[data-testid="shared-discards-region"]')?.click()` },
      { waitForCameraSettled: true },
      { waitMs: 400 },
    ],
  },
  'match-river-zoom-landscape': {
    owner: 'table',
    // Phone landscape: the same tap lifts the camera to 62° over the
    // river block, framed between the zoom header (glass across the
    // chrome row, the far wall behind it) and the footer (~30 px tiles
    // near plan-view vs ~8 px tall from the resting 31° camera). The zoom stays
    // through the player's own turn: the footer's hand rail shows the
    // hand as face thumbnails (tap → the table returns) and carries the
    // gold Draw pill while the player has to draw; the side seats' rows
    // leave the frame's edges. Shot at the user's draw cue, three turns in
    // (six outlasted the hand on a loaded runner — a bot's ron ended it).
    viewport: 'phone-landscape',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { playTurns: 3 },
      { waitForDrawCue: true },
      { waitMs: 400 },
      { evaluate: `document.querySelector('[data-testid="shared-discards-region"]')?.click()` },
      { waitFor: '[data-testid="hand-rail"]', timeout: 10000 },
      { waitForCameraSettled: true },
      { waitMs: 400 },
    ],
  },
  'match-dealt-jade-plum': {
    owner: 'table',
    // Skin coverage: jade felt + plum tile backs (the scene re-tints the
    // felt colour uniform + back gradient live, no rebuild).
    steps: [
      { setSettings: { felt: 'jade', tileBack: 'plum' } },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1500 },
    ],
  },
  'tile-sheet': {
    owner: 'table',
    // Debug: every distinct face standing in rows for glyph inspection.
    steps: [
      { initScript: 'globalThis.__MAHJONG_DEBUG_TILE_SHEET__ = true;' },
      ...START_SOLO,
      { waitFor: '[data-testid="table-3d-scene"]', timeout: 20000 },
      { waitMs: 1200 },
    ],
  },
  'match-river-zoom-four-melds': {
    owner: 'table',
    // Phone portrait, zoomed with four melds out (two pengs + two chis,
    // see `FOUR_MELDS_SETUP`) and the next tile drawn: the held hand is
    // two tiles, and the zoom meld shelf (`zoomMeldShelf`) is wider than
    // the block at 1.3×, so its scale shrinks until the four groups
    // exactly span the block minus its margins (~1.09× in the reserved
    // block; the fitted early-hand block is narrower still). Round 5
    // verified this geometrically only; shoot at phone and phone-small.
    viewport: 'phone',
    steps: [
      { initScript: FOUR_MELDS_INIT },
      ...START_SOLO,
      { waitForOwnHand: true },
      { waitMs: 1600 },
      { evaluate: FOUR_MELDS_SETUP },
      ...FOUR_MELDS_CLAIM('Peng'),
      ...FOUR_MELDS_CLAIM('Peng'),
      ...FOUR_MELDS_CLAIM('Chi'),
      ...FOUR_MELDS_CLAIM('Chi'),
      { waitForDrawCue: true, timeout: 40000 },
      { clickTestId: 'wall-draw-next' },
      { waitMs: 1600 },
      { evaluate: `document.querySelector('[data-testid="shared-discards-region"]')?.click()` },
      { waitForCameraSettled: true },
      { waitMs: 400 },
    ],
  },
  'match-river-zoom-sink': {
    owner: 'table',
    // Motion still: the portrait river zoom's walls caught mid-sink. The
    // 360 ms `vanish` is stretched ×200 (72 s) so the moment is broad
    // enough to hit through the verifier's capture latency: 45 s in, the
    // stacks' lower tiles' tops sit ≈ 0.1–0.2 above the felt (the shadow
    // bias band the round-5 critic saw faint light speckles in, where a
    // caster's top face tied with the felt's shadow depth) and the upper
    // tiles are still ~0.7 above. Tiles sinking past `SHADOW_CAST_FLOOR`
    // leave the shadow pass (`sinkCastsShadow`), so the felt around the
    // stacks reads clean. The bots are parked meanwhile so no discard
    // crawls through the air at ×200; the camera eases in at its own pace.
    viewport: 'phone',
    steps: [
      ...START_SOLO,
      { waitForOwnHand: true },
      { playTurns: 6 },
      { waitMs: 1200 },
      // Slow motion from here only (the seam is read when a flight starts),
      // so the six turns' discards have landed by the time the walls sink.
      {
        evaluate:
          'globalThis.__MAHJONG_TEST_MOTION_SLOWMO__ = 200; globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 600000;',
      },
      { evaluate: `document.querySelector('[data-testid="shared-discards-region"]')?.click()` },
      { waitMs: 45000 },
    ],
  },
};

export const DEFAULT_SEED = 5;

/** Per-subsystem perf budgets (mid tier). See ARCHITECTURE.md §4. */
export const BUDGETS = {
  table: { drawCalls: 40, triangles: 150_000, programs: 12, frameMsP95: 8, textures: 12 },
  menu: { drawCalls: 20, triangles: 80_000, programs: 10, frameMsP95: 8, textures: 10 },
  // Settings states open the sheet *over the live 3D table*, so the
  // page total is the table's programs / textures plus the preview's
  // (`__MAHJONG_PERF__` sums live canvases): a 12 + 6 program ceiling,
  // not the preview's own. 14 / 14 was the preview-alone number and
  // failed `settings @ phone-landscape` (17 / 19) on the baseline build.
  settings: { drawCalls: 48, triangles: 160_000, programs: 18, frameMsP95: 8, textures: 20 },
  tutorial: { drawCalls: 48, triangles: 160_000, programs: 14, frameMsP95: 8, textures: 14 },
  // The replay player mounts the match's TableScene: the table budget.
  replay: { drawCalls: 40, triangles: 150_000, programs: 12, frameMsP95: 8, textures: 12 },
};

/**
 * Viewports, in CSS px. `phone` is a phone *in a browser*: 1080×1830
 * device px of viewport once the address bar and system bars take
 * their share of a 1080×2400 panel, i.e. ≈ 412×697 CSS px at dpr 2.625
 * (aspect 1.69). The old 412×915 full-screen size (aspect 2.22) stays
 * as `phone-tall` for the installed-PWA / fullscreen case, and
 * `phone-small` is a 360×640 budget phone — the shortest band the
 * portrait layout must still fit at ≥ 40 px hand tiles.
 */
export const VIEWPORTS = {
  phone: { width: 412, height: 700, dpr: 2.625, mobile: true },
  'phone-tall': { width: 412, height: 915, dpr: 2, mobile: true },
  'phone-small': { width: 360, height: 640, dpr: 3, mobile: true },
  'phone-landscape': { width: 915, height: 412, dpr: 2, mobile: true },
  // The 412×700 browser phone turned on its side: 700 CSS px wide, so
  // the landscape lobby's card column is ~440 px (round-6 menu critic:
  // the rack squeezed to 216×34 and "Replays" broke mid-word).
  'phone-landscape-short': { width: 700, height: 412, dpr: 2.625, mobile: true },
  tablet: { width: 834, height: 1194, dpr: 2, mobile: true },
  desktop: { width: 1440, height: 900, dpr: 1, mobile: false },
};
