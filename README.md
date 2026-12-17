# github-event-notifier

Small, **public**, configurable [GitHub](https://docs.github.com/en/webhooks) webhook receiver that runs as **AWS Lambda** behind a **Lambda function URL**. It verifies each delivery, deduplicates on `X-GitHub-Delivery`, matches **config-driven rules**, optionally **reruns failed jobs** for specific failure patterns, and **forwards** a normalized JSON payload to your automation (for example MergeOps).

GitHub **workflow runs** and **registrant-authenticated custom events** (`POST /events/{source}`) are supported.

## How it works

```mermaid
sequenceDiagram
  participant GH as GitHub
  participant L as Lambda URL
  participant D as DynamoDB dedupe
  participant SM as Secrets Manager
  participant API as GitHub API
  participant M as Your webhook

  GH->>L: workflow_run + HMAC signature
  L->>SM: webhook secret / token
  L->>L: allowlist + verify sha256
  L->>D: conditional put deliveryId
  alt new delivery
    L->>API: jobs / rerun / PR checks
    L->>M: forward JSON (+ optional HMAC)
  end
```

1. **Verify** `X-Hub-Signature-256` using a secret per repository or organization (from Secrets Manager, referenced in config).
2. **Allowlist** repositories via globs in config (`owner/repo`, `owner/*`).
3. **Dedupe** with a DynamoDB item keyed by `X-GitHub-Delivery` and a TTL attribute (`expiresAt`). Duplicates return `200` without re-running side effects.
4. **Match rules** on `event`, `action`, and fields such as `conclusion`, workflow name globs, failed job name substrings, and **exact** failed step names (step matching avoids treating unrelated job script failures as spot allocation failures).
5. **Outcomes**: `forward` (HTTP POST with optional `X-Notifier-Signature` or custom header) and/or `rerun-failed-jobs`.
6. **Optional runtime subscriptions**: AI agents register **forward-only** rules at runtime (see [Agent subscriptions API](#agent-subscriptions-api)). Static YAML rules still own reruns and other actions.

### Built-in action: `rerun-failed-jobs`

Reruns only when all of the following hold:

- The webhook payload is still the **latest** `run_attempt` (re-fetched from the GitHub API).
- `run_attempt` is **strictly below** `maxAttempts` (default **3**). At the cap, rerun is skipped and the forwarded payload sets `actionTaken.stuck: true`.
- The run is not `in_progress` or `queued`.
- If the run references pull requests, each PR is **open** and **not merged**.

Uses the GitHub API: [`POST .../actions/runs/{run_id}/rerun-failed-jobs`](https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run).

### Forwarded payload (shape)

```json
{
  "deliveryId": "…",
  "repo": "owner/repo",
  "event": "workflow_run",
  "workflowName": "CI",
  "runId": 123,
  "htmlUrl": "https://github.com/…",
  "runAttempt": 1,
  "branch": "feature/x",
  "pullRequestNumbers": [99],
  "headSha": "abc…",
  "conclusion": "failure",
  "failedJobs": [
    {
      "name": "Start EC2 self-hosted runner",
      "id": 1,
      "failedSteps": [{ "name": "Fail when all spot launch attempts failed", "number": 2 }]
    }
  ],
  "actionTaken": {
    "type": "rerun-failed-jobs",
    "requested": true
  }
}
```

## Configuration

- **Source of truth**: YAML in **SSM Parameter Store** (name passed as `config_ssm_parameter_name`). See [`config.example.yaml`](config.example.yaml) for placeholders and the two starter rules.
- **Secrets never belong in git**. Config references Secrets Manager **names** only:
  - Webhook HMAC secrets (`webhookSecrets`)
  - Outbound forward signing secret (`forward.secretId`)
  - GitHub token (`github.tokenSecretId`)

### Rule reference

| Field | Meaning |
|--------|---------|
| `name` | Stable identifier (logged and returned in tests) |
| `event` | GitHub event header, e.g. `workflow_run` |
| `action` | Payload `action`, e.g. `completed` |
| `match.conclusion` | Workflow run conclusion, e.g. `failure` |
| `match.workflowNamePattern` | Glob against `workflow_run.name` |
| `match.failedJobNameContains` | Substring match on failed job names (requires jobs API) |
| `match.failedStepNameExact` | Exact name match on a **failed** step |
| `outcomes[].forward` | `url`, optional `secretId`, optional `signatureHeader` (default `X-Notifier-Signature`) |
| `outcomes[].action` | `rerun-failed-jobs` with optional `maxAttempts` |

### Runtime subscriptions (config)

When `subscriptions` is present in YAML, registrants may call the REST API on the **same Lambda function URL** (distinct paths; GitHub deliveries stay on `/`).

| Field | Meaning |
|--------|---------|
| `subscriptions.deliveryHealth.endpointMaxConsecutiveFailures` | Disable after this many consecutive countable failures when the streak’s worst category is `endpoint` (default `3`) |
| `subscriptions.deliveryHealth.rejectedMaxConsecutiveFailures` | Same for `rejected` (default `3`) |
| `subscriptions.deliveryHealth.transientMaxConsecutiveFailures` | Same for `transient` (default `10`) |
| `subscriptions.deliveryHealth.transientMinFailureSpanSeconds` | Transient disable also requires first→last failure in the streak to span at least this long (default `86400`) |
| `subscriptions.deliveryHealth.maxRetryAfterSeconds` | Cap for `Retry-After` on `408`/`429` (default `3600`) |
| `subscriptions.forwardHostAllowlist` | Optional HTTPS host allowlist for agent forward URLs |
| `subscriptions.registrants[].id` | Stable id stored on each subscription |
| `subscriptions.registrants[].keySecretId` | Secrets Manager secret holding the registrant API key (preferred) |
| `subscriptions.registrants[].keyHash` | Alternative: sha256 hex digest of the API key |
| `subscriptions.registrants[].permissions` | Optional. `read` and/or `write` (default `["read"]` when omitted). `read` allows subscription API; `write` allows `POST /events/{source}`. |
| `subscriptions.registrants[].writeSources` | Optional. When `write` is enabled, limits custom event ingress to these source slugs; omit to allow any valid `{source}`. |
| `subscriptions.registrants[].allowedLabelPrefixes` | Required when `read` is enabled: registrant may only manage labels starting with one of these prefixes. Optional for write-only registrants. |

**Label takeover:** Subscriptions are keyed by a human-readable `label` (e.g. `mergeops-ci-failures`), not by agent id. `PUT` with an existing label **replaces** the forward URL, filter, and signing secret reference. The previous forward URL stops receiving events immediately. The record keeps `lastReplacedAt`, `previousForwardUrlHost`, and `previousRegistrantId` when replaced.

**Delivery health (not time TTL):** Forwards use `redirect: manual` (no redirect following). Registered subscriptions are updated per delivery; static YAML forwards still fail the Lambda on error but do not maintain subscription health.

| Response | Category | Effect |
|----------|-----------|--------|
| **2xx** | success | Reset all failure counters and `retryAfterUntil`; set `lastSuccessAt` |
| **410 Gone** | gone | Delete subscription immediately |
| **401, 403, 404, 405**, **301**, **308** | endpoint | Count toward shared `consecutiveFailures`; disable at endpoint threshold (default 3) |
| **400, 413, 415, 422**, other **4xx** not above | rejected | Same; logs status + truncated body; disable at rejected threshold (default 3) |
| **408**, **429** | throttled | Does **not** increment failures; sets `retryAfterUntil` from `Retry-After` (capped); skip forwards until then |
| **302**, **303**, **307**, other **3xx** | transient | Count toward failures |
| **5xx**, timeouts, DNS/network | transient | Count toward failures; disable at transient threshold (default 10) **and** streak spans at least `transientMinFailureSpanSeconds` |

**Streak rule:** One shared `consecutiveFailures` counter. Each countable failure also updates `streakWorstCategory` (`endpoint` > `rejected` > `transient`). When the counter reaches the threshold for the **worst category seen in the current streak**, the label becomes **`disabled`** (still in GET; not forwarded). Any **2xx** clears the streak. **PUT** takeover or **PATCH** with a new `forward.url` re-enables and resets health fields.

GET returns `status`, `consecutiveFailures`, `streakWorstCategory`, `retryAfterUntil`, `lastStatus`, `lastCategory`, `lastActionTaken`, `disabledReason`, and timestamp fields.

**Security limits:** Registered rules may only **forward**. Repository globs on a subscription must stay inside the global `allowlist`. Forward URLs must be `https://`; optional host allowlist applies. Registrants authenticate with API keys (constant-time compare); failed auth returns a generic `401` without hinting whether the key or label failed.

### GitHub authentication

Store a token in Secrets Manager and point `github.tokenSecretId` at it. Grant **Actions: read & write** and **Pull requests: read** on each hooked repository.

| Approach | Notes |
|----------|--------|
| **GitHub App** (preferred) | Install on orgs/repos; use installation access token in the secret; narrow permissions; rotates via app credentials. |
| **Fine-grained PAT** | Simpler to bootstrap; scope to required repos and permissions; rotate on a schedule. |

Document your chosen approach in your internal runbooks; this repo intentionally stays account-agnostic.

## Install in another repo

Install from Git (no npm publish). Pin a commit SHA so deploys stay reproducible:

```bash
npm i -D github:bahulneel/github-event-notifier#<sha>
```

From your consumer project root (for example `grok-bot-devops`), keep **`.env`** and **`config.yaml`** in that repo — not under `node_modules`. Terraform local data (`.terraform/<PROJECT_NAME>/`), setup artifacts (`./.setup-artifacts`), and generated `backend.hcl` / `terraform.tfvars` also live in the consumer cwd.

```bash
cp node_modules/github-event-notifier/.env.example .env   # or maintain your own
cp node_modules/github-event-notifier/config.example.yaml config.yaml
# edit .env and config.yaml (no secret values in git)
npx github-event-notifier setup --dry-run
```

All subcommands refuse **`AWS_PROFILE=fme`**.

| Command | Purpose |
|---------|---------|
| `setup` | One-time bootstrap: state bucket, generated Secrets Manager secrets, SSM config upload, Lambda bundle build, `terraform apply`, optional `gh` webhooks |
| `deploy` | Rebuild the Lambda bundle and `terraform apply` (no new secrets or bucket bootstrap) |
| `update` | Config-only: refresh SSM, create newly referenced secrets, `terraform apply` for `.env`/var changes (no rebuild unless you run `deploy`) |
| `status` | Read-only: resolve function URL from Terraform state, `GET /?format=json` (use `--format text` for plain text) |
| `remove` | `terraform destroy` — type the stack name (`PROJECT_NAME`) to confirm, or pass `--yes`. Keeps the state bucket and secrets unless `--purge-state` / `--purge-secrets`. Removes `gh` webhooks only if `setup` created them (tracked under `.setup-artifacts/github-webhooks-created.txt`) |

Shared flags on every command: `--env-file <path>` (default `./.env`), `--config <path>` (SSM YAML, default `./config.yaml` or `CONFIG_FILE_PATH` from `.env`), `--dry-run`.

```bash
npx github-event-notifier setup --env-file ./.env --config ./config.yaml
npx github-event-notifier deploy --yes
npx github-event-notifier update --config ./config.yaml
npx github-event-notifier status --format text
npx github-event-notifier remove --yes
npx github-event-notifier --help
npx github-event-notifier --version
```

`scripts/setup.sh` in this repository is a thin wrapper around `github-event-notifier setup`.

## First-time setup (recommended)

From your laptop (macOS or Linux), with [AWS CLI](https://aws.amazon.com/cli/), [Terraform](https://developer.hashicorp.com/terraform/install) **≥ 1.6** ( **≥ 1.10** for S3 `use_lockfile`), [Node 22](https://nodejs.org/), [pnpm](https://pnpm.io/), and optionally [GitHub CLI](https://cli.github.com/) for the webhook step:

```bash
cp .env.example .env
# edit .env (profile, region, state bucket, paths — no secret values)
./scripts/setup.sh
# equivalent:
# npx github-event-notifier setup
```

The CLI reads `.env` (override with `--env-file`); **existing environment variables win** over the file. It refuses AWS profile **`fme`**, bootstraps the Terraform state bucket when missing, creates **Secrets Manager** secrets (generated webhook/registrant/forward keys; placeholder for the GitHub API token you must replace), uploads config to **SSM**, runs **`pnpm run bundle`** and **`terraform apply`**, prints the function URL plus `/`, `/prompt`, and `/subscriptions`, and can register GitHub webhooks (`GITHUB_WEBHOOK_REPOS` and/or repeated `--github-webhook owner/repo`). Flags: `--dry-run`, `--yes`, `--help`. Non-secret values you may need locally are written under `SETUP_ARTIFACTS_DIR` (mode `0600`, gitignored). Safe to re-run.

## Provision (Terraform, manual)

The script automates the flow below. Requirements: same tools as above. Use whatever AWS credentials your shell already uses (for example `AWS_PROFILE` in `.env`); this repo does not name a specific account or profile.

Manual order:

### One-time state bucket bootstrap (your account)

Create a private S3 bucket for Terraform state (names are placeholders):

```bash
export AWS_REGION=eu-west-2
export TF_STATE_BUCKET=your-terraform-state-bucket-name

aws s3api create-bucket \
  --bucket "$TF_STATE_BUCKET" \
  --region "$AWS_REGION" \
  --create-bucket-configuration LocationConstraint="$AWS_REGION"

aws s3api put-bucket-versioning \
  --bucket "$TF_STATE_BUCKET" \
  --versioning-configuration Status=Enabled

aws s3api put-bucket-encryption \
  --bucket "$TF_STATE_BUCKET" \
  --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

aws s3api put-public-access-block \
  --bucket "$TF_STATE_BUCKET" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

Copy [`terraform/backend.hcl.example`](terraform/backend.hcl.example) to `terraform/backend.hcl` (gitignored), set `bucket`, `key`, and `region`. Native S3 locking uses `use_lockfile = true` (Terraform **≥ 1.10** recommended).

### Application secrets and config

1. **Secrets Manager** — example names match `config.example.yaml`:
   - Webhook signing secret(s) shared with GitHub.
   - GitHub API token for the Lambda.
   - Optional forward signing secret for MergeOps.
   - Optional per-registrant API keys for the [subscriptions API](#agent-subscriptions-api) (`subscriptions.registrants[].keySecretId`).
2. **SSM config** — edit `config.example.yaml` locally, then upload:
   ```bash
   aws ssm put-parameter \
     --name "/github-event-notifier/config" \
     --type String \
     --value file://config.example.yaml \
     --overwrite
   ```

### Build, then Terraform apply

The Lambda is bundled with **esbuild** into `dist/handler.mjs` (ESM, `handler.handler`). **Build before every plan/apply** when application code changes:

```bash
pnpm install
pnpm run bundle
cp terraform/terraform.tfvars.example terraform/terraform.tfvars
# edit terraform/terraform.tfvars (region, config_ssm_parameter_name, …)

cd terraform
terraform init -backend-config=backend.hcl
terraform plan
terraform apply
```

Note the output **`webhook_function_url`**. To use a zip you built elsewhere, set `lambda_zip_path` instead of relying on `archive_file`.

| Variable | Purpose |
|----------|---------|
| `project_name` | Prefix for Lambda, table, IAM, logs |
| `aws_region` | Region for all resources |
| `config_ssm_parameter_name` | SSM parameter holding YAML |
| `log_retention_days` | CloudWatch retention |
| `dedupe_ttl_seconds` | Default dedupe TTL if omitted in config |
| `secrets_manager_name_prefix` | IAM scope for `GetSecretValue` (default `github-event-notifier/`) |

Terraform outputs include `webhook_function_url`, `dedupe_table_name`, `subscriptions_table_name`, and `config_ssm_parameter_name`.

**DynamoDB (on-demand):**

| Table | Key | TTL | Purpose |
|-------|-----|-----|---------|
| `${project_name}-dedupe` | `deliveryId` | `expiresAt` | GitHub delivery deduplication |
| `${project_name}-subscriptions` | `label` | — | Runtime agent forward subscriptions (health fields on item) |

**Lambda environment** (set by Terraform): `CONFIG_SSM_PARAMETER`, `DEDUPE_TABLE_NAME`, `DEDUPE_TTL_SECONDS`, `SUBSCRIPTIONS_TABLE_NAME`.

IAM is least-privilege: logs on the function log group; `dynamodb:PutItem` on the dedupe table; `dynamodb:GetItem`, `PutItem`, `DeleteItem`, and `Scan` on the subscriptions table; `ssm:GetParameter` on one parameter; `secretsmanager:GetSecretValue` under the configured prefix (covers webhook, GitHub token, forward signing, and registrant API keys). Lambda charges apply per invocation. Subscription API routes (`/subscriptions/*`) and custom event ingress (`POST /events/{source}`) use the same **Lambda function URL** as GitHub webhooks (no separate API Gateway configuration in this stack).

To use runtime subscriptions, add the `subscriptions` block to your SSM YAML (see `config.example.yaml`) and create registrant API key secrets before agents call the API.

### Optional: Terraform-managed GitHub webhooks

Disabled by default. Set `manage_github_webhooks = true` and provide:

- `github_webhook_repositories` — list of `owner/repo` strings (any orgs your token can administer).
- Webhook secret via **`github_webhook_secret`** (`TF_VAR_…`, sensitive) **or** `github_webhook_secret_sm_name` (Secrets Manager; Lambda IAM already allows the prefix).
- **`github_token`** — PAT or GitHub App token with permission to manage webhooks on those repositories (classic: `admin:repo_hook` or `repo`; fine-grained: Administration → Webhooks read/write per repo).

Terraform registers **Workflow runs** only, `application/json`, active, pointing at the Lambda function URL. You can still add webhooks manually (see below) and leave this off.

### Lighter dedupe alternatives

DynamoDB + TTL is the default (durable across invocations, cents per month at low volume). For single-instance experiments you could swap in an in-memory store (not durable) or document S3 conditional writes; production multi-invocation setups should keep DynamoDB.

## Agent subscriptions API

All routes use the **function URL** base. Authenticate with `Authorization: Bearer <api-key>` or `X-Api-Key: <api-key>`.

| Method | Path | Description |
|--------|------|-------------|
| `PUT` | `/subscriptions/{label}` | Create or replace a forward subscription for `label` (takeover) |
| `PATCH` | `/subscriptions/{label}` | Partial update on an existing active subscription |
| `GET` | `/subscriptions` | List active subscriptions visible to the registrant (`?prefix=` optional) |
| `GET` | `/subscriptions/{label}` | Get one subscription |
| `DELETE` | `/subscriptions/{label}` | Delete a subscription |

**Register or replace** (successor agent takes over the label):

```bash
curl -sS -X PUT "https://YOUR_FUNCTION_URL/subscriptions/mergeops-ci-failures" \
  -H "Authorization: Bearer YOUR_REGISTRANT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "forward": {
      "url": "https://your-agent-host.example/hooks/ci-failures",
      "secretId": "github-event-notifier/forward/agent",
      "signatureHeader": "X-Notifier-Signature"
    },
    "event": "workflow_run",
    "action": "completed",
    "match": { "conclusion": "failure" },
    "repoPatterns": ["your-org/*"]
  }'
```

`repoPatterns` (alias `repos`) accepts one or more globs (`owner/repo`, `owner/*`, `owner/prefix-*`). Patterns are validated on register/update: non-empty, max length, must fit the global allowlist; `*/*` is rejected unless the allowlist is not overly broad.

**List** (only labels matching the registrant’s allowed prefixes):

```bash
curl -sS "https://YOUR_FUNCTION_URL/subscriptions?prefix=mergeops-" \
  -H "X-Api-Key: YOUR_REGISTRANT_API_KEY"
```

**Partial update** (`PATCH` requires an existing label; keeps the current `registrantId` unless you `PUT` to take over). Send only fields to change. A new `forward.url` re-enables a `disabled` subscription and resets delivery-health counters:

```bash
curl -sS -X PATCH "https://YOUR_FUNCTION_URL/subscriptions/mergeops-ci-failures" \
  -H "Authorization: Bearer YOUR_REGISTRANT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"forward":{"url":"https://your-agent-host.example/hooks/ci-failures-v2"},"match":{"conclusion":"failure"}}'
```

GET responses include delivery-health fields (`status`, `consecutiveFailures`, `streakWorstCategory`, `lastStatus`, `lastCategory`, `lastActionTaken`, `disabledReason`, `retryAfterUntil`, and failure timestamps).

**Delete**:

```bash
curl -sS -X DELETE "https://YOUR_FUNCTION_URL/subscriptions/mergeops-ci-failures" \
  -H "Authorization: Bearer YOUR_REGISTRANT_API_KEY"
```

At delivery time, active subscriptions are loaded (cached ~45s per warm Lambda) and evaluated with the **same matcher** as static rules. For **workflow_run** deliveries, the repo must match the global **allowlist** and the subscription’s **repo pattern** (case-insensitive globs on `owner/name`, field `repoPatterns` or `repos`). The notifier sends **at most one forward per target URL** per delivery (GitHub or custom).

### Custom event ingress (`POST /events/{source}`)

Authenticated producers (for example a `work-graph` Lambda) can emit JSON events on the same function URL. Use the same registrant credentials as the subscriptions API (`Authorization: Bearer <key>` or `X-Api-Key: <key>`).

| Field | Rules |
|-------|--------|
| `{source}` path segment | Slug `^[a-z0-9][a-z0-9_-]{0,63}$` |
| `event` | Required; `^[a-z0-9][a-z0-9._-]{0,127}$` |
| `deliveryId` | Optional idempotency key (max 128 chars); defaults to a UUID. Deduped in DynamoDB as `custom:{source}:{deliveryId}` |
| `occurredAt` | Optional ISO-8601 timestamp (defaults to now) |
| `payload` | Required JSON object (not array/null) |

```bash
curl -sS -X POST "https://YOUR_FUNCTION_URL/events/work-graph" \
  -H "Authorization: Bearer YOUR_REGISTRANT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "event": "work_graph.changed",
    "deliveryId": "optional-idempotency-key",
    "occurredAt": "2026-12-17T20:00:00.000Z",
    "payload": { "nodes": 12 }
  }'
```

Response shape: `{ deliveryId, source, event, matched, forwarded, deduplicated? }` (`200` when rules matched, `202` when none matched).

**Custom-event subscriptions** (via `PUT /subscriptions/{label}`) use `event` (exact name or trailing `.*` prefix wildcard such as `work_graph.*`), required `source` (same slug as the ingress path), optional `filter` map (`Record<string, string | number | boolean>`) checked against top-level `payload` keys. Repo patterns are not used and the global GitHub allowlist is not required for matching. `action` is optional for custom events.

Forwarded custom-event body:

```json
{
  "schemaVersion": 1,
  "kind": "custom_event",
  "source": "work-graph",
  "event": "work_graph.changed",
  "deliveryId": "…",
  "occurredAt": "2026-12-17T20:00:00.000Z",
  "subscription": { "label": "dm-work-graph", "registrant": "dm" },
  "payload": { "…": "…" }
}
```

Outbound HTTPS forwards keep existing `forwardHostAllowlist` checks and optional `X-Notifier-Signature` HMAC signing.

### Service status (`GET /`)

Unauthenticated overview of aggregate health and how to use this function URL. Same host as GitHub webhooks; **GET** only (GitHub deliveries use **POST**).

| Mechanism | Effect |
|-----------|--------|
| `Accept: text/html` | Self-contained HTML page (typical browsers) |
| `Accept: text/plain` | Terminal-friendly plain text |
| `Accept: application/json` | Structured JSON (`usage` object includes routes and delivery-health summary) |
| `?format=html`, `text`, `plain`, or `json` | Overrides `Accept` when valid |

Responses include `Content-Type` for the chosen representation and `Vary: Accept`. If `Accept` is missing or `*/*` (for example default **curl**), the default is **plain text**; browsers that send `text/html` receive HTML.

The payload is **public aggregate data only**: allowlist patterns, static rule count, subscription counts by state and health category, component health (config loaded, subscriptions DynamoDB reachable), and optional **this-instance** timestamps for last webhook received and last successful delivery. It never lists subscription labels, forward URLs, registrant ids, or secret names.

Optional Lambda environment variables: `SERVICE_VERSION` (defaults to package version `0.1.0`) and `GIT_COMMIT` or `SOURCE_COMMIT` for deploy revision metadata.

```bash
curl -sS "https://YOUR_FUNCTION_URL/"
curl -sS -H "Accept: application/json" "https://YOUR_FUNCTION_URL/"
curl -sS "https://YOUR_FUNCTION_URL/?format=html"
```

### Agent prompt (`GET /prompt`)

Unauthenticated instructions for AI agents. Customize with query parameters. Each configurable value in the template is a **declared placeholder**: supplied query values are substituted; omitted values appear as `<name>[^name]` with **footnotes** at the end (`accepted` descriptions). There are no hard-coded defaults in the template (including `baseUrl`).

| Query | Meaning |
|-------|---------|
| `baseUrl` | Notifier HTTPS base URL (function URL, no trailing slash) |
| `label` | Subscription label |
| `webhookUrl` | Your inbound HTTPS hook URL |
| `repoPattern` | Repo glob (e.g. `your-org/*`) |
| `events` | GitHub event filter (e.g. `workflow_run`) |
| `workflowAction` | GitHub action filter (e.g. `completed`) |
| `forwardSecretIdRef` | Secrets Manager name for forward signing |
| `forwardSignatureHeader` | Outbound HMAC header name |
| `agentName` | Agent display name |
| `labelPrefix` | Allowed label prefix for your registrant |
| `format=json` | Return `{ "prompt", "placeholders" }` with per-field `supplied`, `value`, and `accepted` |

Secrets are never included in the prompt body.

```bash
curl -sS "https://YOUR_FUNCTION_URL/prompt?label=mergeops-ci&repoPattern=your-org/*"
curl -sS "https://YOUR_FUNCTION_URL/prompt?format=json"
```

## Hook up a repository webhook

In each GitHub repository (repeat per repo or use org webhooks with matching secrets):

1. **Settings → Webhooks → Add webhook**
2. **Payload URL**: the `webhook_function_url` Terraform output
3. **Content type**: `application/json`
4. **Secret**: same value as in Secrets Manager for that repo or org
5. **Events**: **Workflow runs** only (other events are ignored with `202`)

## Rotate secrets

1. Create a new secret value in Secrets Manager (new version or new secret id).
2. Update GitHub webhook secret and/or forward target verification if applicable.
3. Update config `secretId` references if names change.
4. No Lambda rebuild needed for secret **value** rotation when the secret id stays the same (re-apply only if IAM or env changes).

## Local development

```bash
pnpm install
pnpm test
pnpm run lint
pnpm run build
pnpm run bundle
```

## Cost notes

- **Lambda**: per request and duration (GitHub API calls add a few hundred ms).
- **DynamoDB**: on-demand writes per unique delivery, subscription changes, and forward-health updates; TTL deletes expired dedupe rows only.
- **Secrets Manager**: per secret per month.
- **SSM Parameter Store**: standard parameters are free tier friendly.
- **No NAT/VPC** in the default Terraform stack.

## License

Use and modify for your own orgs; keep secrets out of the repo.