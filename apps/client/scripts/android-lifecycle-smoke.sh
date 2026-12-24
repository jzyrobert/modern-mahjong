#!/usr/bin/env bash
#
# android-lifecycle-smoke.sh — exercises the app's mid-hand
# foreground/background/foreground lifecycle on a booted AVD using
# Android UIAutomator (`uiautomator dump` + XML bounds taps):
#
#   1. Installs the APK and launches the launcher activity.
#   2. Waits for the Lobby UI ("Play vs bots"), taps into a solo
#      waiting room, and taps "Start match" to enter an active hand.
#   3. Verifies the mid-hand match shell is active (`content-desc="Open menu"`
#      visible, main menu gone) and lets the opening dice ceremony settle.
#   4. Sends the app to the background (`KEYCODE_HOME`), issues a
#      non-fatal `MODERATE` memory trim, and sleeps ~35 s (crossing
#      Android's background-throttle window).
#   5. Foregrounds the activity via `am start` and asserts:
#      - Process is alive (`pidof`) and activity holds foreground focus.
#      - The active mid-hand match UI is still restored (did NOT reset
#        back to the main lobby).
#      - Zero `FATAL EXCEPTION` / `AndroidRuntime: FATAL` lines hit
#        logcat for our package or React Native / Expo runtime.
#
# All screenshots, UI hierarchy dumps, and logcat captures land under
# `apps/client/lifecycle-smoke/` for CI artefact triage.

set -euo pipefail

ADB="${ADB:-adb}"
PACKAGE_ID="${PACKAGE_ID:-com.modernmahjong.app}"
APK_PATH="${APK_PATH:-apps/client/app-preview.apk}"
OUT_DIR="apps/client/lifecycle-smoke"
BACKGROUND_SECONDS="${BACKGROUND_SECONDS:-35}"

mkdir -p "$OUT_DIR"

# Dump the current UI hierarchy XML to the given host path. When the
# screen never sits still for a second, `uiautomator dump` gives up after
# ten, exits 0 and writes nothing. Both copies are therefore deleted first:
# an old dump must not pass for the current screen.
dump_ui() {
  local dest="$1" out
  for _ in 1 2 3; do
    rm -f "$dest"
    "$ADB" shell rm -f /sdcard/.lifecycle-dump.xml
    out=$("$ADB" shell uiautomator dump /sdcard/.lifecycle-dump.xml 2>&1 || true)
    if "$ADB" pull /sdcard/.lifecycle-dump.xml "$dest" >/dev/null 2>&1 && [ -s "$dest" ]; then
      return 0
    fi
    sleep 1
  done
  echo "  no UI dump: $out"
  return 1
}

# Locate the centre coordinates ("x y") of the first node in an
# already-dumped UIAutomator XML file whose `content-desc` or `text`
# matches any of the supplied extended-regex patterns and has non-zero
# on-screen bounds.
center_of_any() {
  local xml="$1"
  shift
  local pat m coords cx cy
  for pat in "$@"; do
    m=$(grep -oE "(content-desc|text)=\"$pat\"[^>]*bounds=\"\\[[0-9]+,[0-9]+\\]\\[[0-9]+,[0-9]+\\]\"" "$xml" | head -1 || true)
    if [ -n "$m" ]; then
      coords=$(echo "$m" \
        | sed -E 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/' \
        | awk '{ if ($3 > $1 && $4 > $2) printf "%d %d\n", ($1+$3)/2, ($2+$4)/2 }')
      if [ -n "$coords" ]; then
        read -r cx cy <<<"$coords"
        if [ -n "${cx:-}" ] && [ -n "${cy:-}" ] && [ "$cx" -gt 0 ] && [ "$cy" -gt 0 ]; then
          echo "$cx $cy"
          return 0
        fi
      fi
    fi
  done
  return 1
}

# Scroll vertically if needed until one of the matching labels has
# non-zero on-screen bounds, then tap its centre.
scroll_and_tap() {
  local label="$1"
  shift
  local xml="$OUT_DIR/tap-dump.xml"
  local attempt coords cx cy
  for attempt in 1 2 3 4 5 6; do
    if dump_ui "$xml"; then
      coords=$(center_of_any "$xml" "$@" 2>/dev/null || true)
      if [ -n "$coords" ]; then
        read -r cx cy <<<"$coords"
        echo "  tap '$label' at $cx $cy (attempt $attempt)"
        "$ADB" shell input tap "$cx" "$cy"
        return 0
      fi
    fi
    "$ADB" shell input swipe 540 1500 540 500 600
    sleep 1
  done
  echo "::error::Could not find '$label' in UI tree after 6 attempts"
  return 1
}

# Poll the UI tree until the grep extended regex matches or timeout_s
# elapses. Leaves the latest dump at `out_xml`.
wait_for_ui() {
  local timeout_s="$1" out_xml="$2" regex="$3"
  local deadline=$((SECONDS + timeout_s))
  until dump_ui "$out_xml" && grep -qE "$regex" "$out_xml"; do
    if [ "$SECONDS" -ge "$deadline" ]; then return 1; fi
    sleep 1
  done
}

echo "→ Wait for device"
"$ADB" wait-for-device

echo "→ Wait for boot completed"
boot_completed=""
for _ in $(seq 1 60); do
  boot_completed=$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)
  if [ "$boot_completed" = "1" ]; then break; fi
  sleep 2
done
if [ "$boot_completed" != "1" ]; then
  echo "::error::AVD never reported sys.boot_completed=1"
  exit 1
fi

echo "→ Install $APK_PATH"
"$ADB" install -r -t "$APK_PATH"

# Reset logcat so the post-resume scan only sees lines from this run.
"$ADB" logcat -c

echo "→ Launch $PACKAGE_ID"
"$ADB" shell monkey -p "$PACKAGE_ID" -c android.intent.category.LAUNCHER 1 >/dev/null

# Wait for the JS bundle to hydrate and render the main Lobby UI.
if ! wait_for_ui 35 "$OUT_DIR/01-lobby.xml" '(text|content-desc)="(Play vs bots|Practice vs bots|Play solo|Solo)"'; then
  "$ADB" shell screencap -p /sdcard/lobby.png || true
  "$ADB" pull /sdcard/lobby.png "$OUT_DIR/01-foreground.png" >/dev/null 2>&1 || true
  "$ADB" logcat -d > "$OUT_DIR/launch.log" || true
  echo "::error::Lobby UI ('Play vs bots') never appeared within 35s"
  exit 1
fi

"$ADB" shell screencap -p /sdcard/lobby.png
"$ADB" pull /sdcard/lobby.png "$OUT_DIR/01-foreground.png" >/dev/null

# Foreground assertion: dumpsys window must show our package.
focus=$("$ADB" shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -2 || true)
echo "$focus"
if ! echo "$focus" | grep -q "$PACKAGE_ID"; then
  echo "::error::Lobby never reached foreground; mCurrentFocus=$focus"
  "$ADB" logcat -d > "$OUT_DIR/launch.log" || true
  exit 1
fi

pid_before=$("$ADB" shell pidof "$PACKAGE_ID" | tr -d '\r' || true)
if [ -z "$pid_before" ]; then
  echo "::error::App process is gone immediately after launch"
  "$ADB" logcat -d > "$OUT_DIR/launch.log" || true
  exit 1
fi
echo "Foreground process pid=$pid_before"

echo "→ Enter solo waiting room ('Play vs bots')"
scroll_and_tap "Play vs bots" "Play vs bots" "Play solo" "Solo"

if ! wait_for_ui 25 "$OUT_DIR/01b-solo-lobby.xml" '(text|content-desc)="(Start match|Start hand|Deal|Lobby)"'; then
  "$ADB" shell screencap -p /sdcard/solo-lobby-fail.png || true
  "$ADB" pull /sdcard/solo-lobby-fail.png "$OUT_DIR/01b-solo-lobby-fail.png" >/dev/null 2>&1 || true
  "$ADB" logcat -d > "$OUT_DIR/solo-lobby.log" || true
  echo "::error::Solo waiting room ('Start match') did not appear within 25s"
  exit 1
fi

echo "→ Start solo match ('Start match')"
scroll_and_tap "Start match" "Start match" "Start hand" "Deal"

# Give the opening dice ceremony time to settle so we background mid-hand.
sleep 5
echo "→ Waiting for active mid-hand match UI"
if ! wait_for_ui 30 "$OUT_DIR/02-mid-hand.xml" 'content-desc="Open menu"'; then
  "$ADB" shell screencap -p /sdcard/mid-hand-fail.png || true
  "$ADB" pull /sdcard/mid-hand-fail.png "$OUT_DIR/02-mid-hand-fail.png" >/dev/null 2>&1 || true
  "$ADB" logcat -d > "$OUT_DIR/mid-hand.log" || true
  echo "::error::Active match UI ('Open menu') never appeared within 30s"
  exit 1
fi

"$ADB" shell screencap -p /sdcard/mid-hand.png
"$ADB" pull /sdcard/mid-hand.png "$OUT_DIR/02-mid-hand.png" >/dev/null

if grep -qE '(text|content-desc)="Play vs bots"' "$OUT_DIR/02-mid-hand.xml"; then
  echo "::error::Expected active match screen before backgrounding, but main lobby is visible"
  exit 1
fi
echo "Active mid-hand match confirmed"

echo "→ Send to background (HOME), apply memory trim, and sleep ${BACKGROUND_SECONDS}s"
"$ADB" shell input keyevent KEYCODE_HOME
sleep 2
# Gentle memory-pressure signal to exercise Android background trim handlers
# without force-killing the process.
"$ADB" shell am send-trim-memory "$PACKAGE_ID" MODERATE >/dev/null 2>&1 || true
sleep "$BACKGROUND_SECONDS"

# Process can be killed by the OOM/cached-app reaper while backgrounded.
pid_during=$("$ADB" shell pidof "$PACKAGE_ID" | tr -d '\r' || true)
echo "Background process pid=$pid_during"
if [ -z "$pid_during" ]; then
  echo "::warning::App process was reaped during background sleep — resumption will be a cold start. Continuing the smoke anyway."
fi

echo "→ Foreground via am start"
"$ADB" shell am start -n "$PACKAGE_ID/.MainActivity"
sleep 8

"$ADB" shell screencap -p /sdcard/resumed.png
"$ADB" pull /sdcard/resumed.png "$OUT_DIR/03-resumed.png" >/dev/null

pid_after=$("$ADB" shell pidof "$PACKAGE_ID" | tr -d '\r' || true)
if [ -z "$pid_after" ]; then
  echo "::error::App process is not alive after foregrounding"
  "$ADB" logcat -d > "$OUT_DIR/post-resume.log" || true
  exit 1
fi
echo "Resumed process pid=$pid_after"

# Foreground assertion: dumpsys window must again show our package.
focus_after=$("$ADB" shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -2 || true)
echo "$focus_after"
if ! echo "$focus_after" | grep -q "$PACKAGE_ID"; then
  echo "::error::App did not return to the foreground after am start"
  "$ADB" logcat -d > "$OUT_DIR/post-resume.log" || true
  exit 1
fi

# Mid-hand state-restore assertion: the resumed UI must still display the
# active match (`Open menu`) rather than resetting back to the main lobby.
echo "→ Verifying mid-hand match state restored after resume"
if ! wait_for_ui 15 "$OUT_DIR/03-resumed.xml" 'content-desc="Open menu"'; then
  "$ADB" logcat -d > "$OUT_DIR/post-resume.log" || true
  if [ -f "$OUT_DIR/03-resumed.xml" ] && grep -qE '(text|content-desc)="Play vs bots"' "$OUT_DIR/03-resumed.xml"; then
    echo "::error::App reset back to the main lobby after background/resume instead of restoring the active mid-hand match"
  else
    echo "::error::Active match UI ('Open menu') did not restore within 15s after resume"
  fi
  exit 1
fi

if grep -qE '(text|content-desc)="Play vs bots"' "$OUT_DIR/03-resumed.xml"; then
  echo "::error::Main lobby ('Play vs bots') is visible after resume instead of the active match"
  "$ADB" logcat -d > "$OUT_DIR/post-resume.log" || true
  exit 1
fi

# Pull the post-resume slice of logcat for the smoke artefact, and
# fail if it contains anything fatal.
"$ADB" logcat -d > "$OUT_DIR/post-resume.log"
if grep -E "FATAL EXCEPTION|AndroidRuntime: FATAL|--------- beginning of crash" "$OUT_DIR/post-resume.log" \
   | grep -i -- "$PACKAGE_ID\|com.facebook.react\|com.expo" >/dev/null; then
  echo "::error::Fatal crash in logcat after resume:"
  grep -E "FATAL EXCEPTION|AndroidRuntime: FATAL|--------- beginning of crash" "$OUT_DIR/post-resume.log" | head -20
  exit 1
fi

echo "Lifecycle smoke OK — mid-hand match survived background/trim/resume with zero fatal crashes"
