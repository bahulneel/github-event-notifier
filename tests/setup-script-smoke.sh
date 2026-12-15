#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
"${ROOT}/scripts/setup.sh" --help | grep -q -- '--dry-run'
echo "setup.sh --help ok"