export type WorkflowRunEvent = {
  action: string;
  workflow_run: GitHubWorkflowRun;
  repository: GitHubRepository;
  organization?: { login: string };
  sender: { login: string };
};

export type GitHubWorkflowRun = {
  id: number;
  name: string;
  head_branch: string | null;
  head_sha: string;
  run_number: number;
  run_attempt: number;
  event: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  pull_requests: GitHubPullRequestRef[];
};

export type GitHubPullRequestRef = {
  number: number;
  head: { ref: string; sha: string };
  base: { ref: string };
};

export type GitHubRepository = {
  full_name: string;
  name: string;
  owner: { login: string };
};

export type GitHubJob = {
  id: number;
  name: string;
  conclusion: string | null;
  status: string;
  steps?: GitHubStep[];
};

export type GitHubStep = {
  name: string;
  conclusion: string | null;
  status: string;
  number: number;
};

export type FailedJobSummary = {
  name: string;
  id: number;
  failedSteps: { name: string; number: number }[];
};

export type ForwardPayload = {
  deliveryId: string;
  repo: string;
  event: string;
  workflowName: string;
  runId: number;
  htmlUrl: string;
  runAttempt: number;
  branch: string | null;
  pullRequestNumbers: number[];
  headSha: string;
  conclusion: string | null;
  failedJobs: FailedJobSummary[];
  actionTaken: ActionTakenSummary;
};

export type ActionTakenSummary = {
  type: "rerun-failed-jobs" | "none";
  requested: boolean;
  skippedReason?: string;
  stuck?: boolean;
};

export type WebhookSecretRef = {
  secretId: string;
};

export type ForwardOutcomeConfig = {
  url: string;
  secretId?: string;
  signatureHeader?: string;
};

export type RerunOutcomeConfig = {
  action: "rerun-failed-jobs";
  maxAttempts?: number;
};

export type RuleMatchConfig = {
  conclusion?: string;
  workflowNamePattern?: string;
  failedJobNameContains?: string;
  failedStepNameExact?: string;
};

export type CustomEventFilter = Record<string, string | number | boolean>;

export type RuleConfig = {
  name: string;
  event: string;
  action: string;
  match?: RuleMatchConfig;
  /** Custom ingress producer slug; when set, rule applies to `POST /events/{source}` deliveries. */
  source?: string;
  filter?: CustomEventFilter;
  /** Populated for runtime-registered forward rules only. */
  subscriptionMeta?: { label: string; registrantId: string };
  outcomes: Array<
    | { forward: ForwardOutcomeConfig }
    | RerunOutcomeConfig
  >;
};

export type CustomEventDelivery = {
  source: string;
  event: string;
  deliveryId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
};

export type CustomEventForwardPayload = {
  schemaVersion: 1;
  kind: "custom_event";
  source: string;
  event: string;
  deliveryId: string;
  occurredAt: string;
  subscription: { label: string; registrant: string };
  payload: Record<string, unknown>;
};

export type RegistrantPermission = "read" | "write";

export type SubscriptionRegistrant = {
  id: string;
  /** Plain API key in Secrets Manager (preferred). */
  keySecretId?: string;
  /** sha256 hex digest of the API key (alternative to keySecretId). */
  keyHash?: string;
  /** Defaults to `["read"]` when omitted. */
  permissions?: RegistrantPermission[];
  /** When set, limits `POST /events/{source}` to these sources (requires `write`). */
  writeSources?: string[];
  /** Required when `read` is in effective permissions; optional for write-only registrants. */
  allowedLabelPrefixes?: string[];
};

export type ForwardHealthCategory =
  | "success"
  | "gone"
  | "endpoint"
  | "rejected"
  | "throttled"
  | "transient";

export type StreakWorstCategory = "endpoint" | "rejected" | "transient";

export type SubscriptionDeliveryHealthConfig = {
  endpointMaxConsecutiveFailures?: number;
  rejectedMaxConsecutiveFailures?: number;
  transientMaxConsecutiveFailures?: number;
  transientMinFailureSpanSeconds?: number;
  maxRetryAfterSeconds?: number;
};

export type SubscriptionStatus = "active" | "disabled";

export type SubscriptionsConfig = {
  deliveryHealth?: SubscriptionDeliveryHealthConfig;
  /** Optional HTTPS host allowlist (exact host or `*.example.com`). */
  forwardHostAllowlist?: string[];
  registrants: SubscriptionRegistrant[];
};

export type RegisteredSubscriptionBody = {
  forward: ForwardOutcomeConfig;
  event: string;
  action?: string;
  match?: RuleMatchConfig;
  /** Glob patterns `owner/repo` (case-insensitive). Alias: `repoPatterns`. */
  repos?: string[];
  repoPatterns?: string[];
  /** Required when `event` is not `workflow_run`. */
  source?: string;
  filter?: CustomEventFilter;
};

export type RegisteredSubscriptionPatch = {
  forward?: Partial<ForwardOutcomeConfig>;
  event?: string;
  action?: string;
  match?: RuleMatchConfig;
  repos?: string[];
  repoPatterns?: string[];
  source?: string;
  filter?: CustomEventFilter;
};

export type RegisteredSubscriptionRecord = {
  label: string;
  forwardUrl: string;
  forwardSecretId?: string;
  forwardSignatureHeader?: string;
  event: string;
  action: string;
  match?: RuleMatchConfig;
  repos?: string[];
  source?: string;
  filter?: CustomEventFilter;
  status: SubscriptionStatus;
  consecutiveFailures: number;
  streakWorstCategory?: StreakWorstCategory;
  firstFailureAt?: number;
  lastFailureAt?: number;
  lastSuccessAt?: number;
  retryAfterUntil?: number;
  lastStatus?: number;
  lastCategory?: ForwardHealthCategory;
  lastActionTaken?: string;
  disabledReason?: string;
  registrantId: string;
  registeredAt: number;
  lastReplacedAt?: number;
  previousForwardUrlHost?: string;
  previousRegistrantId?: string;
};

export type AppConfig = {
  allowlist: string[];
  webhookSecrets: Record<string, WebhookSecretRef>;
  github: {
    tokenSecretId: string;
  };
  dedupe?: {
    ttlSeconds?: number;
  };
  subscriptions?: SubscriptionsConfig;
  rules: RuleConfig[];
};

export type GitHubClient = {
  getWorkflowRun(
    owner: string,
    repo: string,
    runId: number,
  ): Promise<GitHubWorkflowRun>;
  getWorkflowRunJobs(
    owner: string,
    repo: string,
    runId: number,
  ): Promise<GitHubJob[]>;
  rerunFailedJobs(owner: string, repo: string, runId: number): Promise<void>;
  getPullRequest(
    owner: string,
    repo: string,
    pullNumber: number,
  ): Promise<{ state: string; merged: boolean }>;
};