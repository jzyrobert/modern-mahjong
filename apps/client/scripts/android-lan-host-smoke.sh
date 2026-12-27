#!/usr/bin/env bash
#
# android-lan-host-smoke.sh — hosts a LAN match on a booted AVD (or any
# connected adb device) and plays a guest against it:
#
#   1. Opens "LAN / offline" in the lobby, taps "Host LAN match" and waits
#      for the waiting room. Only pass --after-lifecycle on the disposable
#      emulator that just ran android-lifecycle-smoke.sh.
#   2. Reaches the phone's embedded server through `adb forward`, loads the
#      web client from it, and keeps a WebSocket open without saying
#      anything, as a guest does while thinking. A second guest announces a
#      message larger than the phone's memory, which may not end the match.
#      The phone's screen has to stay on meanwhile: the match stops with it.
#   3. Leaves the match on the phone, which has to tell the guest.
#
# The unit tests in `packages/match-session/test/host-bridge.test.ts` mock the
# native module, so only this script sees NanoHTTPD, the Android manifest and
# the React Native WebSocket work together.
#
# Screenshots, UI dumps and logcat land under `apps/client/lan-host-smoke/`.

set -euo pipefail

OUT_DIR="apps/client/lan-host-smoke"
# `HOST_PORT` in `src/ui/menu/useLanHost.ts`.
PORT=7777
source apps/client/scripts/android-ui.sh

save_evidence() {
  "$ADB" shell screencap -p /sdcard/lan-host.png || true
  "$ADB" pull /sdcard/lan-host.png "$OUT_DIR/$1.png" >/dev/null 2>&1 || true
  "$ADB" logcat -d > "$OUT_DIR/$1.log" || true
}

fail() {
  save_evidence fail
  echo "::error::$1"
  exit 1
}

install_app
"$ADB" shell am force-stop "$PACKAGE_ID"
"$ADB" logcat -c
launch_app

LOBBY='(text|content-desc)="(Host LAN match|LAN / offline|Play vs bots)"'
wait_for_ui 35 "$OUT_DIR/01-lobby.xml" "$LOBBY" || fail "The lobby never appeared within 35s"

# Portrait phones keep the button behind a collapsed row.
if ! center_of_any "$OUT_DIR/01-lobby.xml" "Host LAN match" >/dev/null; then
  echo "→ Open 'LAN / offline'"
  scroll_and_tap "LAN / offline" "LAN / offline" || fail "No 'LAN / offline' row in the lobby"
fi
echo "→ Host a LAN match"
scroll_and_tap "Host LAN match" "Host LAN match" || fail "No 'Host LAN match' button"

# Installing with adb -r preserves the solo hand from the preceding check.
# Exercise the confirmation flow instead of wiping all app data or assuming
# that an arbitrary phone's saved hand belongs to the test.
room="$OUT_DIR/02-waiting-room.xml"
if ! wait_for_ui 30 "$room" 'text="Lobby"|text="Leave current match[?]"'; then
  if grep -q "start the embedded server" "$OUT_DIR/02-waiting-room.xml" 2>/dev/null; then
    fail "The app could not start its embedded server"
  elif grep -q "No LAN address found" "$OUT_DIR/02-waiting-room.xml" 2>/dev/null; then
    fail "No LAN address found: the device is not on Wi-Fi"
  fi
  fail "The waiting room did not appear within 30s"
fi
if grep -Fq 'text="Leave current match?"' "$room"; then
  mv "$room" "$OUT_DIR/01b-confirm-leave.xml"
  [[ "${1:-}" == "--after-lifecycle" ]] || fail "A match is already in progress. Leave it manually before testing."
  echo "→ Leave the previous lifecycle test's solo hand"
  scroll_and_tap "Leave match" "Leave match" || fail "No confirmation to leave the test match"
  wait_for_ui 30 "$room" 'text="Lobby"' || fail "The waiting room did not appear after leaving the test match"
fi

# Shorter than the guest's silence, so only the app can keep the screen on. Set once it hosts:
# until then nothing would, and a slow start would end on a dark screen.
"$ADB" shell settings put global stay_on_while_plugged_in 0
"$ADB" shell settings put system screen_off_timeout 15000

echo "→ Join as a guest who says nothing"
"$ADB" forward "tcp:$PORT" "tcp:$PORT" >/dev/null
GUEST_LOG="$OUT_DIR/guest.log"
node apps/client/scripts/lan-guest-probe.mjs "$PORT" 30 > "$GUEST_LOG" 2>&1 &
guest=$!
until grep -q "Still connected" "$GUEST_LOG"; do
  if ! kill -0 "$guest" 2>/dev/null && ! grep -q "Still connected" "$GUEST_LOG"; then
    cat "$GUEST_LOG"
    fail "The phone did not keep its guest"
  fi
  sleep 1
done
if [[ "$("$ADB" shell dumpsys power)" != *mWakefulness=Awake* ]]; then
  fail "The phone's screen went off while it was hosting"
fi
save_evidence 03-hosting

echo "→ Leave as the host"
scroll_and_tap "Leave" "Leave" || fail "No 'Leave' button in the waiting room"
if ! wait "$guest"; then
  cat "$GUEST_LOG"
  fail "The guest was not told that the host left"
fi
cat "$GUEST_LOG"
echo "LAN host smoke OK — the phone serves the web client, keeps an idle guest and says goodbye"
