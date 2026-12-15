#!/usr/bin/env bash
# Consumer install exactly like grok-bot-devops: npm i -D github:owner/repo#sha (git prepare runs).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COMMIT="$(cd "$ROOT" && git rev-parse HEAD)"
CONSUMER_DIR="$(mktemp -d)"
cleanup() { rm -rf "$CONSUMER_DIR"; }
trap cleanup EXIT

cd "$CONSUMER_DIR"
npm init -y >/dev/null 2>&1
npm i -D "git+file://${ROOT}#${COMMIT}"
npx github-event-notifier --version | grep -q '^0\.'
npx github-event-notifier --help | grep -q '^Commands:'
echo "cli-git-install-smoke ok (commit ${COMMIT})"