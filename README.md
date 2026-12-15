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

- **Source of truth**: YAML in **SSM Parameter Store** (name passed to the stack as `ConfigSsmParameterName`). See [`config.example.yaml`](config.example.yaml) for placeholders and the two starter rules.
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

## Provision (AWS SAM)

Requirements on your laptop: [AWS CLI](https://aws.amazon.com/cli/), [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html), Node 22 (for local tests only).

This agent does **not** provision AWS for you. From a clone of this repo:

1. **Create secrets** in Secrets Manager (example names match `config.example.yaml`):
   - Webhook signing secret(s) shared with GitHub.
   - GitHub API token.
   - Optional forward signing secret for MergeOps.
2. **Upload config** to SSM (String or SecureString), for example:
   ```bash
   aws ssm put-parameter \
     --name "/github-event-notifier/config" \
     --type String \
     --value file://config.example.yaml \
     --overwrite
   ```
   Edit the file locally first so allowlist, URLs, and secret **names** are correct.
3. **Copy** [`samconfig.toml.example`](samconfig.toml.example) to `samconfig.toml` and set `region`, `stack_name`, and `ConfigSsmParameterName`.
4. **Build and provision**:
   ```bash
   sam build
   sam deploy
   ```
5. Note the stack output **`WebhookFunctionUrl`**.

Stack parameters (all generic):

| Parameter | Purpose |
|-----------|---------|
| `ProjectName` | Prefix for Lambda, table, and IAM names |
| `ConfigSsmParameterName` | SSM parameter holding YAML |
| `LogRetentionDays` | CloudWatch retention |
| `DedupeTtlSeconds` | Default dedupe TTL if omitted in config |

IAM is least-privilege for logs, dedupe `PutItem`, one SSM parameter, and `secretsmanager:GetSecretValue` under `github-event-notifier/*`. DynamoDB is on-demand (no idle cost aside from storage). Lambda charges apply per invocation.

### Lighter dedupe alternatives

DynamoDB + TTL is the default (durable across invocations, cents per month at low volume). For single-instance experiments you could swap in an in-memory store (not durable) or document S3 conditional writes; production multi-invocation setups should keep DynamoDB.

## Hook up a repository webhook

In each GitHub repository (repeat per repo or use org webhooks with matching secrets):

1. **Settings → Webhooks → Add webhook**
2. **Payload URL**: the `WebhookFunctionUrl` output
3. **Content type**: `application/json`
4. **Secret**: same value as in Secrets Manager for that repo or org
5. **Events**: **Workflow runs** only (other events are ignored with `202`)

## Rotate secrets

1. Create a new secret value in Secrets Manager (new version or new secret id).
2. Update GitHub webhook secret and/or forward target verification if applicable.
3. Update config `secretId` references if names change.
4. No redeploy needed for secret **value** rotation when the secret id stays the same.

## Local development

```bash
pnpm install
pnpm test
pnpm run lint
pnpm run build
```

## Cost notes

- **Lambda**: per request and duration (GitHub API calls add a few hundred ms).
- **DynamoDB**: on-demand writes per unique delivery; TTL deletes old items.
- **Secrets Manager**: per secret per month.
- **SSM Parameter Store**: standard parameters are free tier friendly.
- **No NAT/VPC** in the default template.

## License

Use and modify for your own orgs; keep secrets out of the repo.