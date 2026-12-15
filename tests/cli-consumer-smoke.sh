#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STUB_DIR="${ROOT}/tests/fixtures/cli-stubs"
PACK_DIR="$(mktemp -d)"
CONSUMER_DIR="$(mktemp -d)"
STUB_LOG="${PACK_DIR}/stub.log"
export STUB_LOG

cleanup() {
  rm -rf "$PACK_DIR" "$CONSUMER_DIR"
}
trap cleanup EXIT

chmod +x "$STUB_DIR"/*

cd "$ROOT"
TARBALL="$(npm pack --silent --pack-destination "$PACK_DIR")"
TARBALL_PATH="$PACK_DIR/$TARBALL"

cd "$CONSUMER_DIR"
npm init -y >/dev/null 2>&1
npm install "$TARBALL_PATH" --save-dev >/dev/null 2>&1

cp "$ROOT/.env.example" ./.env
cp "$ROOT/config.example.yaml" ./config.yaml
# Use paths relative to consumer cwd (.env.example may omit trailing newline)
printf '\n' >>./.env
# Override placeholders for path/terraform stub checks
sed -i 's/^TF_STATE_BUCKET=.*/TF_STATE_BUCKET=test-state-bucket/' ./.env
sed -i 's/^CONFIG_FILE_PATH=.*/CONFIG_FILE_PATH=config.yaml/' ./.env
sed -i 's/^SETUP_ARTIFACTS_DIR=.*/SETUP_ARTIFACTS_DIR=.setup-artifacts/' ./.env

export PATH="$STUB_DIR:$PATH"
run_cli() {
  npx github-event-notifier "$@"
}

run_cli --version | grep -q '^0\.'
run_cli --help | grep -q 'setup'

for cmd in setup deploy update status remove; do
  echo "=== dry-run $cmd ==="
  run_cli "$cmd" --dry-run --yes --env-file ./.env --config ./config.yaml
done

# Consumer-relative artifacts (not under node_modules)
test -f "$CONSUMER_DIR/.setup-artifacts/backend.hcl"
grep -q test-state-bucket "$CONSUMER_DIR/.setup-artifacts/backend.hcl"

# Terraform uses package dir
grep -q '\-chdir=.*/github-event-notifier/terraform' "$STUB_LOG"

# fme profile refusal
if AWS_PROFILE=fme run_cli status --dry-run --env-file ./.env 2>&1 | grep -q 'refusing to run with AWS profile "fme"'; then
  :
else
  echo "expected fme refusal" >&2
  exit 1
fi

# remove requires confirmation without --yes
set +e
OUT=$(printf 'wrong-name\n' | run_cli remove --env-file ./.env --config ./config.yaml 2>&1)
set -e
echo "$OUT" | grep -q 'destroy not confirmed'

echo "cli-consumer-smoke ok"