#!/usr/bin/env bash
#
# eas-local-build.sh <profile> <output.apk> — local EAS Android build that
# tries again when a download failed. Maven Central rate-limits shared CI
# runners. Any other error fails at once: it would only fail again.

set -euo pipefail

profile="$1"
output="$2"

# What Gradle prints when a repository refuses or drops a request.
download_error='Received status code (429|5[0-9][0-9]) from server|javax?\.net\.[A-Za-z.]+Exception'
log="$(mktemp)"

for delay in 60 120 0; do
  if eas build --platform android --profile "$profile" --local --non-interactive --output="$output" 2>&1 | tee "$log"; then
    exit 0
  fi
  if [ "$delay" -eq 0 ] || ! grep -qE "$download_error" "$log"; then
    exit 1
  fi
  echo "::warning::A dependency download failed. Building again in ${delay}s."
  sleep "$delay"
done
