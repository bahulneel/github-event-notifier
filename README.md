# github-event-notifier

Small, **public**, configurable [GitHub](https://docs.github.com/en/webhooks) webhook receiver that runs as **AWS Lambda** behind a **Lambda function URL**. It verifies each delivery, deduplicates on `X-GitHub-Delivery`, matches **config-driven rules**, optionally **reruns failed jobs** for specific failure patterns, and **forwards** a normalized JSON payload to your automation (for example MergeOps).

Workflow runs are the only supported event type today.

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

### GitHub authentication

Store a token in Secrets Manager and point `github.tokenSecretId` at it. Grant **Actions: read & write** and **Pull requests: read** on each hooked repository.

| Approach | Notes |
|----------|--------|
| **GitHub App** (preferred) | Install on orgs/repos; use installation access token in the secret; narrow permissions; rotates via app credentials. |
| **Fine-grained PAT** | Simpler to bootstrap; scope to required repos and permissions; rotate on a schedule. |

Document your chosen approach in your internal runbooks; this repo intentionally stays account-agnostic.

## Provision (Terraform)

Requirements on your laptop: [AWS CLI](https://aws.amazon.com/cli/), [Terraform](https://developer.hashicorp.com/terraform/install) **≥ 1.6**, Node **22** and [pnpm](https://pnpm.io/) (to build the Lambda bundle). Use whatever AWS credentials your shell already uses (for example a named profile via `AWS_PROFILE`); this repo does not reference a specific account or profile.

Nothing in this repository provisions AWS for you automatically. Typical order:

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

IAM is least-privilege: logs on the function log group, `dynamodb:PutItem` on the dedupe table, `ssm:GetParameter` on one parameter, `secretsmanager:GetSecretValue` under the configured prefix. DynamoDB is on-demand. Lambda charges apply per invocation.

### Optional: Terraform-managed GitHub webhooks

Disabled by default. Set `manage_github_webhooks = true` and provide:

- `github_webhook_repositories` — list of `owner/repo` strings (any orgs your token can administer).
- Webhook secret via **`github_webhook_secret`** (`TF_VAR_…`, sensitive) **or** `github_webhook_secret_sm_name` (Secrets Manager; Lambda IAM already allows the prefix).
- **`github_token`** — PAT or GitHub App token with permission to manage webhooks on those repositories (classic: `admin:repo_hook` or `repo`; fine-grained: Administration → Webhooks read/write per repo).

Terraform registers **Workflow runs** only, `application/json`, active, pointing at the Lambda function URL. You can still add webhooks manually (see below) and leave this off.

### Lighter dedupe alternatives

DynamoDB + TTL is the default (durable across invocations, cents per month at low volume). For single-instance experiments you could swap in an in-memory store (not durable) or document S3 conditional writes; production multi-invocation setups should keep DynamoDB.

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
- **DynamoDB**: on-demand writes per unique delivery; TTL deletes old items.
- **Secrets Manager**: per secret per month.
- **SSM Parameter Store**: standard parameters are free tier friendly.
- **No NAT/VPC** in the default Terraform stack.

## License

Use and modify for your own orgs; keep secrets out of the repo.