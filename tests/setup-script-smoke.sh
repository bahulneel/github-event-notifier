#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
"${ROOT}/scripts/setup.sh" --help | grep -q -- 'setup'
echo "setup.sh --help ok"