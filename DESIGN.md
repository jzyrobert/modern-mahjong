# Design guide

Tiles come first, then the next move, then everything else.

## Sources

[Max's post](https://x.com/maxinspo/status/2136754550472056863?s=20) started this direction. Each system has one job here.

| Source | What we use it for |
| --- | --- |
| Apple on [game controls](https://developer.apple.com/design/human-interface-guidelines/game-controls), [touch](https://developer.apple.com/videos/play/wwdc2026/358/) and [motion](https://developer.apple.com/design/human-interface-guidelines/motion) | The base for reach, feedback and movement |
| [Fluent 2](https://fluent2.microsoft.design/layout) | 4 px steps |
| [Atlassian](https://atlassian.design/foundations/spacing/) | 8 px rhythm |
| [Carbon](https://carbondesignsystem.com/elements/spacing/overview/) | Spacing chosen by role |
| [Android](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes) | Layout by window size |
| [Ant Design](https://ant.design/docs/spec/data-display/) | Order of importance in data |

## Look

Use `MENU` in `apps/client/src/ui/menu/palette.ts` and `GLASS` in `apps/client/src/ui/match/tableGlass.tsx`.

| Role | Token |
| --- | --- |
| Ground behind controls | `void0` #0B1512 |
| Main, second and quiet text | `text` #F5EFE0, `text2`, `text3` |
| Next move | `gold` #D8A85A with `goldInk` #241E14 |
| Selected or pressed control | `fillHi`, `hairline` |

- Felt is dark emerald by default. Players can change its colour, so check text on every felt.
- Seat colours come from `SEAT_COLOR`. Use them for wind markers, turn dots and the line under the active player.
- On an upright phone, status is plain ivory text on the table. Leave out boxes, borders, shadows and glows.
- Dialogs, results and desktop controls keep their glass panel. Group things inside it with spacing, because another frame adds clutter and takes width.

## Gold

Solid gold marks the move to make now. Draw, the strongest claim, and a win or kong ready to declare qualify. An upright phone shows one gold Draw, in the tray or in the one-thumb controls. The one-thumb Discard turns gold once a tile is chosen. Turn status, Ready, scores, sort and menus use text or a quiet fill.

## Space and type

| Step | Use |
| --- | --- |
| 4 px | Lines of one item, tray to footer |
| 8 px | Neighbouring controls, hand to tray |
| 12 px | Phone side margin, two halves of the tray |
| 16 px | Separate groups |
| 24 px | Desktop margin |

| Text on an upright phone | Size and weight |
| --- | --- |
| Turn, last discard | 14/18, 600 or 700 |
| Player name | 12/15, 600, or 700 when active |
| Score | 11 |
| Sort | 12 |

Use tabular figures for timers. On an upright phone, show the player's own time once. While the tray has it, the name keeps its score. Keep copy short and calm, as in “Your turn · draw”. Every new text needs `en`, `zh-HK` and `zh-Hans`.

## 3D table on an upright phone

The 2D view has its own sizes.

- The header is 84 px. It has a 44 px control row and a 32 px score strip.
- Under the hand are an 8 px gap, an 84 px tray, a 4 px gap, a 44 px footer and a 12 px margin. These heights are fixed, so the hand never jumps.
- Short phones lower the camera and shrink the hand. Tall phones keep both sides of the table in view and, with height to spare, steepen the camera from 70° to 74°.
- Add the safe-area inset to every edge.
- One-thumb controls sit at the chosen side and take over Draw, sort and the menu.

## When space runs out

1. Keep every legal action and the timer.
2. Give claims the tray.
3. Show Ready as a count when its tiles do not fit. On an upright phone, English has the word and Chinese has the character.
4. Shorten names to one word, then cut them with an ellipsis.
5. Show only wind markers while a message needs the score strip.

Keep scores whole beside or under a shortened name, at 11 px or more. Cut decoration before text size.

Sort may step aside for a claim. Nothing may overlap, wrap out of view or lose its spoken name.

## Touch and focus

Primary controls on upright phones aim for at least 44 × 44 CSS px. Small screens limit this project goal.

- On a 320 px wide phone, a hand tile may have about 42 px of usable width.
- On a 320 px tall landscape phone, claim controls get about 39 to 40 px, and less at 290 px.

Use the free space there, but never take taps from the next tile or button.

On an upright phone in 3D, a tap on the discards zooms in. Holding and sliding reads one tile at a time, zoomed or not. Sliding up on the latest tile looks back. The match menu explains this in one short note, so the table stays free of instructions.

Buttons need a spoken name, visible focus and a pressed state.

## Motion

Movement shows where a tile or the camera went. During zoom the hand holds still. The header and tray grounds appear with the tap, and stay on the way back until the far rail clears the names. Reduced motion reaches the same state quickly.

## Fallbacks

Draw our own tile marks when the system has no Chinese font. The low tier has no parallax or reflections and must stay readable without blur. Browsers without WebGL2 get the 2D view. Tutorials and replays share these rules, and tutorial cards never cover the tile or control they describe.

## Judging a change

Compare real browser screenshots at actual size, before and after.

- Can you find the next move within a second?
- Does any text touch a tile?
- Is gold only on the next move?
- Is any information or control missing?
- Do zoom frames look as clean as resting ones?

| Check | Cover |
| --- | --- |
| Screens | 320×568, 390×844, 412×700, 844×390, 820×1180, 1280×800 |
| Thumb | Off, left, right |
| State | Draw, discard, fullest claim, 13 waits, timer, win |
| Mode | Match, tutorial, replay, zoom in and out |
| Settings | Three languages, no Chinese font, reduced motion, low tier, safe areas |
| Input | Touch, keyboard, screen reader |
