# Web playtest and polish review

The browser game scored **7.4 out of 10** on [the starting build](https://github.com/jzyrobert/modern-mahjong/commit/1514b09a4514d6e6380d7c49e72568792c7596a2) and **9.0 out of 10** after this pass. The biggest improvement is continuity. A player can learn a hand, play it on a phone and review a saved match using the same controls and colors. The old switch between cream and dark menus is gone.

These are design judgments from a December 2026 playtest. The overall score is the weighted mean, rounded to one decimal place. The weights favor the ability to play a hand and operate the controls. Automated checks helped reproduce and verify individual findings.

| Area | Weight | Before | After | What drove the change |
| --- | ---: | ---: | ---: | --- |
| Playing a hand | 30% | 8.5 | 9.2 | Draw responds to keyboard and touch, the next tile gets focus, and adjacent tiles are easier to distinguish on a 3D table. |
| Touch, resizing and keyboard | 25% | 6.5 | 8.6 | Join, leave and start stay reachable. Rotation preserves the active dialog. Keyboard users can tell which replay event is current. |
| Visual consistency | 20% | 7.0 | 9.1 | The 2D and 3D tables share a waiting room, menus, result screens and replay controls. |
| Learning and scoring | 15% | 8.0 | 9.1 | Course progress counts completed work. Practice and coaching agree on useful draws and explain which wins are legal. |
| Navigation and recovery | 10% | 6.5 | 8.6 | Replay filters, file actions, clipboard fallbacks, missing links and offline guides offer clearer next steps. |

## What to look for when playing

### Join a room on a small screen

At 740 × 360 the LAN form hid Cancel and Join match. Rotating through the LAN chooser could also leave an invisible surface intercepting input. The form now scrolls above its actions and responds at 740 × 280, the reduced height used to simulate an open software keyboard. The room reserves separate space for the fullscreen prompt, the match code and the invite link.

We played four seats against a local server in separate browser contexts. The host used a long name and a desktop 2D table. The other players used Traditional Chinese at 740 × 360 in 3D, Simplified Chinese at 320 × 568 in 2D and English at 390 × 844 in 2D. We rotated one player mid-hand and reloaded another. The reloaded player kept their seat and all four clients agreed on the public game state after four discards.

### Change a setting

On a 320 × 568 screen we tapped the labels of all seven settings switches. None responded. Each row now has one control that responds to the label, the explanation and the switch itself. We checked all seven rows with touch and the Space key at 320 × 568, 740 × 360 and 1280 × 720 in all three languages. All rows were at least 260 pixels wide and 59 pixels tall.

### Watch a game

At 568 × 320 the fullscreen prompt covered Stop watching, and the 2D player list pushed the discards below the fold. The fullscreen offer now sits beside the controls. Players and discards share the screen. Tap the dealer and wall count to see names, seat winds and scores at the turn you are watching, including when you rewind.

### Draw and discard

The 3D prompt invited a draw but originally ignored input. At 1440 × 900 the tile targets also overlapped by up to nine pixels. Eight edge probes selected an adjacent tile. All eight selected the intended tile after the change. Starting a draw with the keyboard transfers focus into the hand. The 2D view keeps tile selection available without WebGL and balances long hands across two rows on narrow phones. A failed waiting-room scene frees its space for the 2D controls. Reloading still respects the player’s saved table preference.

At the end of a hand, a small gold seal marks a win in the score panel. You can check the scoring breakdown or start another hand right away. The shuffle indicator shares the next dice roll’s heading. If you dismiss the roll early, it stays over the open felt, clear of player names.

### Learn a move and practice it

During the guided hand the Done button could move 249 pixels between pressing and releasing it. The tutorial now measures the discard’s landing space while the tile is moving. A 600 ms press missed four times in four attempts before the fix. Afterward, all 15 held presses and four ordinary clicks completed the lesson across desktop and phone layouts. The course progress bar tracks completed steps, including when the player jumps to the summary.

Opening Tutorial or LAN on a portrait phone used to drop keyboard focus from the page controls. The same button now stays focused through expansion and collapse. Tab leads to the first lesson or the LAN join button. We checked both paths at 320 × 568 and 390 × 844.

Lighthouse gave the desktop lobby and course full accessibility scores even when the names of lesson buttons omitted their visible numbers. We checked label matching separately with axe across the two screens, three languages and three viewport sizes. The 148 reported instances fell to zero after we included the numbers and visible descriptions and separated adjacent words in the markup. These are repeated observations across 18 views.

Four of the 14 English lesson cards cut off their descriptions. After shortening the copy, all 14 titles and descriptions fit at 320 × 568 and 740 × 360 in each language. We measured all cards, including those outside the initial view, in Chromium with two font setups, Firefox and WebKit.

On a 320 × 568 phone, the opening lesson used to cover two players’ rolls. It now fits four pairs of dice above the instructions. In landscape, the scoring lesson places its caption beside the hand. We rotated both lessons with the 2D and 3D tables and checked that the dice, winning tiles, breakdown button and lesson controls stayed in view.

The puzzle screen separates Daily, Practice and Skill Drills. Switching from a daily hand to practice keeps the same challenge type. Selecting the active practice mode again keeps the hand. The Next button moves keyboard focus to the new challenge. In a replay, arrow keys on speed or seat choices change that setting without seeking through the hand.

### Check a recommendation

The original calculator displayed a zero for some options it had never evaluated. We compared the calculations behind each recommendation with a direct count of useful tiles for each daily puzzle from 28 December 2025 through 27 December 2026. Across 365 daily discard hands, 780 of 1,825 rows in the first five recommendations had incorrect counts. That affected 339 hands. The updated calculator and the puzzle engine agreed on the distance from ready and the useful tile count for all 3,764 candidates. Tied options can appear in a different order. We also checked 1,096 waits across 365 daily wait puzzles.

We then entered all 730 hands into the browser calculator in each of the three languages. Across 2,190 entries, the displayed counts and accessible labels matched the expected values. The first five discards appeared in the right order by distance and count, and each hand opened on its top choice. We cycled through 320, 390, 740 and 1,280 pixel widths and found no options cut off horizontally. These checks establish consistency with this game’s rules. Other tables can use different scoring rules.

| Example hand | What to check |
| --- | --- |
| [Compare discards](https://mahjong.robertj.in/calculator?h=12789m377p55667sE) | Discarding 6 sou leaves 47 improving copies. Discarding 1 man leaves 45. The ranking considers distance from ready first. |
| [Three-faan minimum](https://mahjong.robertj.in/calculator?h=123m456p789s45s88p&min=3) | All eight copies qualify only on self-draw. A discard win would score two faan. |
| [Mixed waits](https://mahjong.robertj.in/calculator?h=123m456p789sEE88p9p&min=3) | After discarding 9 pin, two of four copies qualify. The self-draw estimate is 2 out of 122. |

An early-game hint showed **75 live** while the wall showed **68 left**. The useful copies could include tiles hidden in other hands or the dead wall. We simulated 64 hands using seeds 61520–61583. Each seat used a different bot strategy. We varied the dealer and the minimum of 0, 1, 3 or 5 faan. The useful count exceeded the wall count in 587 of 3,522 discard decisions after a draw. Coaching now says **unseen** and explains what the estimate includes. The detail view distinguishes exhausted waits and wins that need a particular scoring method.

A tie can hide a useful difference. In 47 decisions that left the hand ready, the coach suggested more than one discard. In 21 of those decisions, the first two choices left different sets of useful tiles. Players can compare the alternatives in the explanation without committing a discard.

### Review the same hand

Choose **Save replay** in the menu or on the score panel. The game saves progress up to that point and adds each completed hand. **Stop saving** leaves the existing copy in the library. We checked that a failed update preserved the previous copy and that a later hand saved after storage became available again. Sharing or exporting a recording is a separate action.

Open a saved match, change seats and rotate the screen. The latest discard remains visible and the dealer stays marked. Both views have the same controls for playback, speed, point of view, analysis and files. On a wide 2D table, selecting a recent event seeks to its frame. The danger map occupies the same column and closing it restores the list. On a phone, file actions move into the options menu. Clipboard denial offers selectable text.

## Keeping one visual language

- Use the shared [palette](../apps/client/src/ui/menu/palette.ts) for dark jade surfaces, ivory lettering and gold actions. Keep ivory tile faces, colored suits and seat indicators legible on every felt. Reserve red for warnings, destructive actions and the dealer seal.
- Use the shared [table controls](../apps/client/src/ui/match/tableGlass.tsx) and [menu buttons](../apps/client/src/ui/menu/MenuButtons.tsx) in the waiting room and on the table. Choose a filled gold button for the primary action, an outlined button for secondary actions and a highlight with a checked state for a selection. Use a separate label for each filter group.
- Give each view a clear next action. Use text or an icon with an accessible name, visible keyboard focus and an explicit selected or expanded state. Place dismiss and confirm actions outside scrolling forms when space is tight.
- Treat 2D and 3D as ways to draw the table. Keep the same player vocabulary, back navigation, menus, dialogs, results and replay actions. Preserve the stored `classic` value and existing links for people who prefer the lightweight view.
- Ship for browsers and the installable web app. New Android APK builds and releases are retired. Mobile browser users can join a compatible LAN host by address and code.

## Coverage and limits

The playtest covered the lobby, settings, statistics, public room browser, solo and multiplayer play, spectator view, course and tutorials, tile reference, daily challenges, hand calculator, rules and scoring guides, saved and shared replays, missing routes and recovery from errors. We used deterministic hands and controlled responses for permissions, unavailable services and missing files.

Most checks used Chromium with simulated touch or mouse input at widths from 320 to 1440 pixels and software WebGL. We sampled English, Traditional Chinese and Simplified Chinese and ran additional browser checks in Firefox and WebKit. A simulated viewport cannot establish performance on a physical phone. Local multiplayer does not measure independent internet connections. The score describes this playtest. We have no usability data from first-time players or people using a screen reader.

### Next priorities

1. Try a full hand on a midrange phone with the browser bars moving, an actual keyboard open and several exposed melds. Measure tap errors and frame pacing on both table views.
2. Walk through drawing, claiming, opening a sheet and reviewing a saved hand with VoiceOver and TalkBack. Listen for focus order and redundant announcements.
3. Move one device between Wi-Fi and mobile data in a four-player game. Check seat recovery, timing, spectators and replay continuity.
4. Ask a first-time player to explain a suggestion and a self-draw-only wait in their own words. Use their answers to refine the terminology.
