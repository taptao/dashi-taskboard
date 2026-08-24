#!/bin/bash
# Start one isolated Codex window that Taskboard and session-title-updater share.

set -euo pipefail

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  cat <<'EOF'
Usage: npm run codex:shared

Starts or reuses one isolated Codex window on a single TCP CDP endpoint.
Defaults to port 9333, which is also used by session-title-updater.
The Taskboard sidebar attaches to that window and does not open the Taskboard page automatically.

Environment overrides:
  CODEX_CDP_PORT       TCP CDP port (default: 9333)
  CODEX_APP_BIN        ChatGPT/Codex application binary
  CODEX_SHARED_PROFILE Dedicated browser profile directory
EOF
  exit 0
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Load optional local secrets/overrides (e.g. TAVILY_API_KEY, DEEPSEEK_API_KEY,
# COFFEE_CATALOG_BASE_URL, CODEX_TASKBOARD_INSTANCE_TOKEN) from
# ~/.codex-taskboard.env so the chain can restart with a plain `npm run codex:shared`.
LOCAL_ENV="${CODEX_TASKBOARD_LOCAL_ENV:-${HOME}/.codex-taskboard.env}"
if [ -f "$LOCAL_ENV" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$LOCAL_ENV"
  set +a
fi

PORT="${CODEX_CDP_PORT:-9333}"
APP_BIN="${CODEX_APP_BIN:-/Applications/ChatGPT.app/Contents/MacOS/ChatGPT}"
PROFILE_DIR="${CODEX_SHARED_PROFILE:-${HOME}/Library/Application Support/Codex Taskboard/shared-cdp-profile}"
CDP_URL="http://127.0.0.1:${PORT}/json/version"

if ! [[ "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  echo "CODEX_CDP_PORT must be an integer between 1 and 65535" >&2
  exit 2
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 or newer is required" >&2
  exit 1
fi

if ! curl -fsS --max-time 1 "$CDP_URL" >/dev/null 2>&1; then
  if [ ! -x "$APP_BIN" ]; then
    echo "Codex application binary not found: $APP_BIN" >&2
    exit 1
  fi
  mkdir -p "$PROFILE_DIR"
  echo "Starting shared Codex on CDP port ${PORT}..."
  nohup "$APP_BIN" \
    "--user-data-dir=${PROFILE_DIR}" \
    "--remote-debugging-address=127.0.0.1" \
    "--remote-debugging-port=${PORT}" \
    "--remote-allow-origins=http://127.0.0.1:${PORT}" \
    >/tmp/codex-taskboard-shared-cdp.log 2>&1 &

  for _ in $(seq 1 30); do
    if curl -fsS --max-time 1 "$CDP_URL" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
fi

if ! curl -fsS --max-time 1 "$CDP_URL" >/dev/null 2>&1; then
  echo "Codex CDP did not become ready at ${CDP_URL}" >&2
  exit 1
fi

echo "Shared CDP ready on ${PORT}; attaching Taskboard without auto-open."
cd "$ROOT_DIR"
exec node scripts/codex-injector.mjs --watch --attach-existing --port "$PORT"
