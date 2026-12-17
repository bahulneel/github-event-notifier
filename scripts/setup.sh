#!/usr/bin/env bash
# Thin wrapper around the github-event-notifier CLI (kept for docs and PATH ergonomics).
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
exec node "${ROOT_DIR}/cli/bin/github-event-notifier.mjs" setup "$@"