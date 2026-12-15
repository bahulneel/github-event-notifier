#!/usr/bin/env bash
# Back-compat wrapper — logic lives in the Node CLI.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
exec node "${SCRIPT_DIR}/../cli/github-event-notifier.mjs" setup "$@"