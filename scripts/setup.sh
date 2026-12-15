#!/usr/bin/env bash
# First-time / idempotent laptop provision for github-event-notifier.
# macOS bash 3.2 compatible. Requires: aws, terraform, node, pnpm; gh if GitHub webhooks run.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

DRY_RUN=0
ASSUME_YES=0
ENV_FILE="${ROOT_DIR}/.env"
GITHUB_WEBHOOK_ARGS=""

usage() {
  cat <<'EOF'
Usage: scripts/setup.sh [options]

  Reads settings from .env (override path with --env-file). Existing environment
  variables take precedence over the file. Never put secret values in .env.

Options:
  --env-file PATH       Path to env file (default: repo root .env)
  --github-webhook R    Register workflow_run webhook for owner/repo (repeatable)
  --dry-run             Print actions only; no AWS, Terraform, or GitHub changes
  --yes, -y             Skip interactive confirmations
  --help, -h            Show this help

Steps: preflight → state bucket → Secrets Manager → SSM config → bundle → Terraform
       → print URLs → optional GitHub webhooks (gh api).

EOF
}

log() {
  printf '%s\n' "$*"
}

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

run() {
  if [ "$DRY_RUN" = 1 ]; then
    log "[dry-run] $*"
    return 0
  fi
  "$@"
}

aws_cmd() {
  if [ -n "${AWS_PROFILE:-}" ]; then
    aws --profile "$AWS_PROFILE" "$@"
  else
    aws "$@"
  fi
}

confirm() {
  local prompt="$1"
  if [ "$ASSUME_YES" = 1 ]; then
    return 0
  fi
  printf '%s [y/N] ' "$prompt"
  local ans
  read -r ans
  case "$ans" in
    y | Y | yes | YES) return 0 ;;
    *) return 1 ;;
  esac
}

load_env_file() {
  local file="$1"
  [ -f "$file" ] || die "missing env file: $file (copy .env.example to .env)"
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      '' | \#*) continue ;;
      *=*)
        local key="${line%%=*}"
        local val="${line#*=}"
        key="$(printf '%s' "$key" | tr -d '[:space:]')"
        case "$val" in
          \"*\") val="${val#\"}"; val="${val%\"}" ;;
          \'*\') val="${val#\'}"; val="${val%\'}" ;;
        esac
        case "$key" in
          *[!a-zA-Z0-9_]* | '') die "invalid env key in $file: $key" ;;
        esac
        eval "current=\"\${${key}:-}\""
        if [ -z "$current" ]; then
          eval "export ${key}=\$(printf '%s' \"\$val\")"
        fi
        ;;
      *) die "invalid line in $file (expected KEY=VALUE): $line" ;;
    esac
  done <"$file"
}

require_nonempty() {
  local missing=""
  local name
  for name in "$@"; do
    eval "val=\"\${${name}:-}\""
    if [ -z "$val" ]; then
      missing="${missing} ${name}"
    fi
  done
  if [ -n "$missing" ]; then
    die "missing required setting(s):${missing}"
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --yes | -y)
      ASSUME_YES=1
      shift
      ;;
    --env-file)
      [ "$#" -ge 2 ] || die "--env-file requires a path"
      ENV_FILE="$2"
      shift 2
      ;;
    --github-webhook)
      [ "$#" -ge 2 ] || die "--github-webhook requires owner/repo"
      GITHUB_WEBHOOK_ARGS="${GITHUB_WEBHOOK_ARGS} $2"
      shift 2
      ;;
    --help | -h)
      usage
      exit 0
      ;;
    *)
      die "unknown argument: $1 (try --help)"
      ;;
  esac
done

load_env_file "$ENV_FILE"

if [ -z "${AWS_PROFILE+x}" ] || [ -z "${AWS_PROFILE}" ]; then
  export AWS_PROFILE=default
fi

require_nonempty \
  AWS_REGION \
  PROJECT_NAME \
  TF_STATE_BUCKET \
  TF_STATE_KEY \
  CONFIG_SSM_PARAMETER_NAME \
  CONFIG_FILE_PATH \
  GITHUB_WEBHOOK_SECRET_SM_NAME \
  SETUP_ARTIFACTS_DIR

if [ "$AWS_PROFILE" = "fme" ]; then
  die 'refusing to run with AWS profile "fme" (use your personal default profile)'
fi

if [ ! -f "$CONFIG_FILE_PATH" ]; then
  die "config file not found: $CONFIG_FILE_PATH"
fi

# --- Preflight tools ---
for tool in aws terraform node pnpm; do
  command -v "$tool" >/dev/null 2>&1 || die "required command not found: $tool"
done

WEBHOOK_REPOS=""
if [ -n "${GITHUB_WEBHOOK_REPOS:-}" ]; then
  WEBHOOK_REPOS="$(printf '%s' "$GITHUB_WEBHOOK_REPOS" | tr ',' ' ')"
fi
WEBHOOK_REPOS="${WEBHOOK_REPOS}${GITHUB_WEBHOOK_ARGS}"
WEBHOOK_REPOS="$(printf '%s' "$WEBHOOK_REPOS" | awk '{$1=$1;print}')"

if [ -n "$WEBHOOK_REPOS" ]; then
  command -v gh >/dev/null 2>&1 || die "gh CLI required for GitHub webhook step"
fi

PARSED_WEBHOOK_SECRET_IDS=""
PARSED_REGISTRANT_KEY_SECRET_IDS=""
PARSED_GITHUB_TOKEN_SECRET_ID=""
PARSED_FORWARD_SECRET_IDS=""

# --- AWS identity ---
if [ "$DRY_RUN" = 1 ]; then
  log "[dry-run] would verify AWS credentials for profile: $AWS_PROFILE"
else
  IDENTITY_JSON="$(aws_cmd sts get-caller-identity --output json)"
  ACCOUNT_ID="$(printf '%s' "$IDENTITY_JSON" | sed -n 's/.*"Account": *"\([0-9]*\)".*/\1/p')"
  ARN="$(printf '%s' "$IDENTITY_JSON" | sed -n 's/.*"Arn": *"\([^"]*\)".*/\1/p')"
  log "AWS profile: $AWS_PROFILE"
  log "AWS account: $ACCOUNT_ID"
  log "AWS ARN:     $ARN"
  confirm "Provision github-event-notifier in this account?" || die "aborted by user"
fi

mkdir -p "$SETUP_ARTIFACTS_DIR"
if [ "$DRY_RUN" = 0 ]; then
  chmod 700 "$SETUP_ARTIFACTS_DIR"
fi

NOTES_FILE="${SETUP_ARTIFACTS_DIR}/setup-notes.txt"
touch_notes() {
  if [ "$DRY_RUN" = 1 ]; then
    log "[dry-run] would append setup notes to $NOTES_FILE"
    return
  fi
  umask 077
  touch "$NOTES_FILE"
  chmod 600 "$NOTES_FILE"
}

write_artifact() {
  local path="$1"
  local body="$2"
  if [ "$DRY_RUN" = 1 ]; then
    log "[dry-run] would write artifact $path (mode 0600)"
    return
  fi
  umask 077
  printf '%s\n' "$body" >"$path"
  chmod 600 "$path"
  log "wrote $path (mode 0600)"
}

secret_exists() {
  local name="$1"
  if [ "$DRY_RUN" = 1 ]; then
    return 1
  fi
  aws_cmd secretsmanager describe-secret --secret-id "$name" >/dev/null 2>&1
}

ensure_generated_secret() {
  local name="$1"
  local artifact_basename="$2"
  if secret_exists "$name"; then
    log "secret already exists: $name"
    return
  fi
  local value
  value="$(openssl rand -hex 32)"
  if [ "$DRY_RUN" = 1 ]; then
    log "[dry-run] would create secret: $name"
    return
  fi
  aws_cmd secretsmanager create-secret \
    --name "$name" \
    --secret-string "$value" \
    --description "github-event-notifier (created by scripts/setup.sh)" \
    >/dev/null
  log "created secret: $name"
  write_artifact "${SETUP_ARTIFACTS_DIR}/${artifact_basename}" \
    "Secret id: ${name}
Store this value only if you need it outside Secrets Manager; it is also in SM.

${value}
"
}

ensure_manual_secret_placeholder() {
  local name="$1"
  local note="$2"
  if secret_exists "$name"; then
    log "secret already exists: $name"
    return
  fi
  local value
  value="$(openssl rand -hex 32)"
  if [ "$DRY_RUN" = 1 ]; then
    log "[dry-run] would create placeholder secret: $name"
    return
  fi
  aws_cmd secretsmanager create-secret \
    --name "$name" \
    --secret-string "$value" \
    --description "github-event-notifier placeholder (replace via AWS console/CLI)" \
    >/dev/null
  log "created placeholder secret: $name"
  touch_notes
  {
    printf '%s\n' "- $name: $note"
  } >>"$NOTES_FILE"
}

# --- Bootstrap state bucket ---
bootstrap_state_bucket() {
  local bucket="$TF_STATE_BUCKET"
  local region="$AWS_REGION"
  if [ "$DRY_RUN" = 1 ]; then
    log "[dry-run] would ensure S3 state bucket: $bucket"
    return
  fi
  if aws_cmd s3api head-bucket --bucket "$bucket" 2>/dev/null; then
    log "state bucket exists: $bucket"
  else
    log "creating state bucket: $bucket"
    if [ "$region" = "us-east-1" ]; then
      aws_cmd s3api create-bucket --bucket "$bucket" --region "$region"
    else
      aws_cmd s3api create-bucket \
        --bucket "$bucket" \
        --region "$region" \
        --create-bucket-configuration "LocationConstraint=$region"
    fi
  fi
  aws_cmd s3api put-bucket-versioning \
    --bucket "$bucket" \
    --versioning-configuration Status=Enabled
  aws_cmd s3api put-bucket-encryption \
    --bucket "$bucket" \
    --server-side-encryption-configuration \
    '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
  aws_cmd s3api put-public-access-block \
    --bucket "$bucket" \
    --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
}

if [ "${TF_STATE_USE_LOCKFILE:-true}" != "true" ]; then
  log "note: TF_STATE_USE_LOCKFILE is not true; configure a DynamoDB lock table separately if needed"
fi

bootstrap_state_bucket

# --- Terraform backend config ---
BACKEND_HCL="${ROOT_DIR}/terraform/backend.hcl"
if [ "$DRY_RUN" = 1 ]; then
  log "[dry-run] would write $BACKEND_HCL"
else
  cat >"$BACKEND_HCL" <<EOF
bucket       = "${TF_STATE_BUCKET}"
key          = "${TF_STATE_KEY}"
region       = "${AWS_REGION}"
encrypt      = ${TF_STATE_ENCRYPT:-true}
use_lockfile = ${TF_STATE_USE_LOCKFILE:-true}
EOF
  log "wrote $BACKEND_HCL"
fi

# --- Dependencies and Lambda bundle ---
run pnpm install --frozen-lockfile

# shellcheck disable=SC1091
eval "$(node scripts/parse-config-for-setup.mjs "$CONFIG_FILE_PATH")"

run pnpm run bundle

# --- Secrets Manager ---
touch_notes

for sid in $PARSED_WEBHOOK_SECRET_IDS; do
  base="$(basename "$sid")"
  ensure_generated_secret "$sid" "webhook-${base}.txt"
done

for sid in $PARSED_REGISTRANT_KEY_SECRET_IDS; do
  base="$(basename "$sid")"
  ensure_generated_secret "$sid" "registrant-${base}-api-key.txt"
done

for sid in $PARSED_FORWARD_SECRET_IDS; do
  ensure_generated_secret "$sid" "forward-$(basename "$sid").txt"
done

if [ -n "${PARSED_GITHUB_TOKEN_SECRET_ID:-}" ]; then
  ensure_manual_secret_placeholder \
    "$PARSED_GITHUB_TOKEN_SECRET_ID" \
    "Replace secret value with a GitHub PAT or App installation token (Actions read/write, PR read)."
fi

# --- SSM config ---
if [ "$DRY_RUN" = 1 ]; then
  log "[dry-run] would put SSM parameter $CONFIG_SSM_PARAMETER_NAME from $CONFIG_FILE_PATH"
else
  aws_cmd ssm put-parameter \
    --name "$CONFIG_SSM_PARAMETER_NAME" \
    --type String \
    --value "file://${CONFIG_FILE_PATH}" \
    --overwrite \
    >/dev/null
  log "updated SSM parameter: $CONFIG_SSM_PARAMETER_NAME"
fi

# --- Terraform vars ---
TFVARS="${ROOT_DIR}/terraform/terraform.tfvars"
LOG_RETENTION_DAYS="${LOG_RETENTION_DAYS:-14}"
DEDUPE_TTL_SECONDS="${DEDUPE_TTL_SECONDS:-604800}"
SECRETS_MANAGER_NAME_PREFIX="${SECRETS_MANAGER_NAME_PREFIX:-github-event-notifier/}"

if [ "$DRY_RUN" = 1 ]; then
  log "[dry-run] would write $TFVARS"
else
  cat >"$TFVARS" <<EOF
aws_region                = "${AWS_REGION}"
config_ssm_parameter_name = "${CONFIG_SSM_PARAMETER_NAME}"
project_name              = "${PROJECT_NAME}"
log_retention_days        = ${LOG_RETENTION_DAYS}
dedupe_ttl_seconds        = ${DEDUPE_TTL_SECONDS}
secrets_manager_name_prefix = "${SECRETS_MANAGER_NAME_PREFIX}"
EOF
  log "wrote $TFVARS"
fi

export TF_VAR_aws_region="$AWS_REGION"
export TF_VAR_config_ssm_parameter_name="$CONFIG_SSM_PARAMETER_NAME"

TERRAFORM_DIR="${ROOT_DIR}/terraform"
if [ "$DRY_RUN" = 1 ]; then
  log "[dry-run] would run: terraform -chdir=terraform init -backend-config=backend.hcl"
  log "[dry-run] would run: terraform -chdir=terraform plan"
  log "[dry-run] would run: terraform -chdir=terraform apply"
  FUNC_URL="https://example.lambda-url.${AWS_REGION}.on.aws/"
else
  (cd "$TERRAFORM_DIR" && terraform init -backend-config=backend.hcl -input=false)
  (cd "$TERRAFORM_DIR" && terraform plan -input=false -out=tfplan)
  confirm "Apply Terraform plan?" || die "aborted before terraform apply"
  (cd "$TERRAFORM_DIR" && terraform apply -input=false tfplan)
  FUNC_URL="$(cd "$TERRAFORM_DIR" && terraform output -raw webhook_function_url)"
fi

BASE_URL="${FUNC_URL%/}"
log ""
log "Function URL (GitHub webhooks): ${BASE_URL}/"
log "Agent prompt:                 ${BASE_URL}/prompt"
log "Subscriptions API:            ${BASE_URL}/subscriptions"

if [ -f "$NOTES_FILE" ]; then
  log ""
  log "Manual follow-ups: $NOTES_FILE"
fi

# --- Optional GitHub webhooks via gh ---
setup_github_webhook() {
  local full="$1"
  local owner="${full%%/*}"
  local repo="${full#*/}"
  if [ -z "$owner" ] || [ -z "$repo" ]; then
    die "invalid repo (want owner/repo): $full"
  fi

  local hook_url="${BASE_URL}/"
  local secret
  if [ "$DRY_RUN" = 1 ]; then
    log "[dry-run] would ensure GitHub webhook on $full -> $hook_url"
    return
  fi
  secret="$(aws_cmd secretsmanager get-secret-value \
    --secret-id "$GITHUB_WEBHOOK_SECRET_SM_NAME" \
    --query SecretString \
    --output text)"

  local hook_id
  hook_id="$(gh api "repos/${owner}/${repo}/hooks" --paginate \
    --jq ".[] | select(.config.url == \"${hook_url}\") | .id" | head -n 1)"

  if [ -n "$hook_id" ]; then
    log "updating GitHub webhook $hook_id on $full"
    # shellcheck disable=SC2102
    gh api "repos/${owner}/${repo}/hooks/${hook_id}" -X PATCH \
      -f active=true \
      -f 'events[]=workflow_run' \
      -f "config[url]=${hook_url}" \
      -f 'config[content_type]=json' \
      -f 'config[insecure_ssl]=0' \
      -f "config[secret]=${secret}" >/dev/null
  else
    log "creating GitHub webhook on $full"
    # shellcheck disable=SC2102
    gh api "repos/${owner}/${repo}/hooks" -X POST \
      -f name=web \
      -f active=true \
      -f 'events[]=workflow_run' \
      -f "config[url]=${hook_url}" \
      -f 'config[content_type]=json' \
      -f 'config[insecure_ssl]=0' \
      -f "config[secret]=${secret}" >/dev/null
  fi
}

if [ -n "$WEBHOOK_REPOS" ]; then
  if [ "$DRY_RUN" = 1 ]; then
    :
  else
    confirm "Register GitHub workflow_run webhooks for:${WEBHOOK_REPOS}?" || die "aborted before GitHub webhooks"
  fi
  for repo in $WEBHOOK_REPOS; do
    setup_github_webhook "$repo"
  done
fi

log ""
log "Setup complete."