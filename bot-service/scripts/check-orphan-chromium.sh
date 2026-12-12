#!/usr/bin/env bash
set -euo pipefail

PROFILES_DIR="${BOT_PROFILES_DIR:-/tmp/wrapup-bot-profiles}"
MATCHES="$(pgrep -af "chromium|chrome" | grep -F "$PROFILES_DIR" || true)"

if [ -n "$MATCHES" ]; then
  echo "Found orphan bot browser processes for $PROFILES_DIR:"
  echo "$MATCHES"
  exit 1
fi

echo "OK: No orphan bot Chromium processes found for $PROFILES_DIR."
