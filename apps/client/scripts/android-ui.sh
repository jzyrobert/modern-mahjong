#!/usr/bin/env bash
#
# android-ui.sh — helpers for the Android smoke scripts, which source it from
# the repository root: wait for a device, install the APK, and read and tap the
# screen through UIAutomator. Dumps and screenshots land in `$OUT_DIR`.

ADB="${ADB:-adb}"
PACKAGE_ID="${PACKAGE_ID:-com.modernmahjong.app}"
APK_PATH="${APK_PATH:-apps/client/app-preview.apk}"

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

# Wait for the device to boot, then install the APK.
install_app() {
  echo "→ Wait for device"
  "$ADB" wait-for-device

  echo "→ Wait for boot completed"
  local boot_completed=""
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
}

launch_app() {
  echo "→ Launch $PACKAGE_ID"
  "$ADB" shell monkey -p "$PACKAGE_ID" -c android.intent.category.LAUNCHER 1 >/dev/null
}
