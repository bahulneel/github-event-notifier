#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STUB_DIR="${ROOT}/tests/stubs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

export CLI_STUB_LOG="${TMP}/stub.log"
: >"$CLI_STUB_LOG"

cd "$ROOT"
pnpm run bundle >/dev/null
TGZ="$(npm pack --silent)"

CONSUMER="${TMP}/consumer"
mkdir -p "$CONSUMER/config"
cd "$CONSUMER"
npm init -y >/dev/null 2>&1
npm install "${ROOT}/${TGZ}" >/dev/null 2>&1

cp "${ROOT}/.env.example" .env
cp "${ROOT}/tests/fixtures/consumer-notifier.yaml" config/notifier.yaml
sed -i 's/^PROJECT_NAME=.*/PROJECT_NAME=pack-test-stack/' .env
cat >>.env <<'EOF'

TF_STATE_BUCKET=pack-test-state-bucket
CONFIG_SSM_PARAMETER_NAME=/pack-test/config
CONFIG_FILE_PATH=config/notifier.yaml
GITHUB_WEBHOOK_SECRET_SM_NAME=github-event-notifier/webhook/test-org
AWS_REGION=eu-west-2
NOTIFIER_WORK_DIR=.github-event-notifier
SETUP_ARTIFACTS_DIR=./.setup-artifacts
EOF

export PATH="${STUB_DIR}:${PATH}"

run_cli() {
  env PATH="${STUB_DIR}:${PATH}" \
    "${CONSUMER}/node_modules/.bin/github-event-notifier" "$@"
}

DRY_LOG="${TMP}/dry-run.log"
: >"$DRY_LOG"

for cmd in setup deploy update status remove; do
  run_cli "$cmd" --dry-run --env-file .env --config config/notifier.yaml 2>&1 | tee -a "$DRY_LOG" >/dev/null
done

run_cli status --dry-run --env-file .env --config config/notifier.yaml --format text 2>&1 | tee -a "$DRY_LOG" >/dev/null

grep -q "\\[dry-run\\] terraform init" "$DRY_LOG"
grep -q "\\[dry-run\\] terraform plan" "$DRY_LOG"
grep -q "put SSM" "$DRY_LOG"
grep -q "${CONSUMER}/.github-event-notifier" "$DRY_LOG"
grep -q "node_modules/github-event-notifier/scripts/bundle.mjs" "$DRY_LOG"

# refuse fme profile
if AWS_PROFILE=fme run_cli setup --dry-run --env-file .env --config config/notifier.yaml 2>/dev/null; then
  echo "expected failure for AWS_PROFILE=fme" >&2
  exit 1
fi

# remove requires stack name confirmation when not --yes (non-interactive; uses stubs)
if printf '\n' | run_cli remove --env-file .env --config config/notifier.yaml 2>/dev/null; then
  echo "expected remove to abort without matching stack name" >&2
  exit 1
fi

run_cli --version | grep -q .
run_cli --help | grep -q setup

echo "cli-consumer-pack ok"