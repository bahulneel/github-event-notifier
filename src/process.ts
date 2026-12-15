import {
  evaluateAndMaybeRerunFailedJobs,
  getMaxAttempts,
} from "./actions/rerun-failed-jobs.js";
import { forwardToWebhook } from "./forward.js";
import { ruleMatchesWorkflowRun, summarizeFailedJobs } from "./matcher.js";
import type {
  ActionTakenSummary,
  AppConfig,
  ForwardPayload,
  GitHubClient,
  GitHubJob,
  RerunOutcomeConfig,
  RuleConfig,
  WorkflowRunEvent,
} from "./types.js";

export type ProcessDeps = {
  config: AppConfig;
  github: GitHubClient;
  resolveSecret: (secretId: string) => Promise<string>;
  /** Additional forward-only rules (runtime agent subscriptions). */
  extraRules?: RuleConfig[];
};

export type ProcessResult = {
  matchedRules: string[];
  forwards: number;
};

export async function processWorkflowRun(
  deliveryId: string,
  event: WorkflowRunEvent,
  deps: ProcessDeps,
): Promise<ProcessResult> {
  const matchedRules: string[] = [];
  let forwards = 0;

  const applicable = [...deps.config.rules, ...(deps.extraRules ?? [])].filter(
    (rule) => rule.event === "workflow_run",
  );

  let jobsCache: GitHubJob[] | undefined;
  const needsJobs = applicable.some(
    (r) =>
      r.match?.failedJobNameContains !== undefined ||
      r.match?.failedStepNameExact !== undefined,
  );
  if (needsJobs) {
    const [owner, repo] = event.repository.full_name.split("/") as [
      string,
      string,
    ];
    jobsCache = await deps.github.getWorkflowRunJobs(
      owner,
      repo,
      event.workflow_run.id,
    );
  }

  let lastActionTaken: ActionTakenSummary = { type: "none", requested: false };
  let rerunEvaluated = false;

  for (const rule of applicable) {
    if (!ruleMatchesWorkflowRun(rule, event, jobsCache)) {
      continue;
    }
    matchedRules.push(rule.name);

    for (const outcome of rule.outcomes) {
      if (
        "action" in outcome &&
        outcome.action === "rerun-failed-jobs" &&
        !rerunEvaluated
      ) {
        lastActionTaken = await runRerunOutcome(outcome, event, deps.github);
        rerunEvaluated = true;
      }
    }
  }

  const failedJobs = jobsCache ? summarizeFailedJobs(jobsCache) : [];

  const forwardedUrls = new Set<string>();

  for (const rule of applicable) {
    if (!matchedRules.includes(rule.name)) {
      continue;
    }
    for (const outcome of rule.outcomes) {
      if ("forward" in outcome) {
        if (forwardedUrls.has(outcome.forward.url)) {
          continue;
        }
        const payload = buildForwardPayload(
          deliveryId,
          event,
          failedJobs,
          lastActionTaken,
        );
        await forwardToWebhook(
          payload,
          outcome.forward,
          deps.resolveSecret,
        );
        forwardedUrls.add(outcome.forward.url);
        forwards += 1;
      }
    }
  }

  return { matchedRules, forwards };
}

async function runRerunOutcome(
  outcome: RerunOutcomeConfig,
  event: WorkflowRunEvent,
  github: GitHubClient,
): Promise<ActionTakenSummary> {
  return evaluateAndMaybeRerunFailedJobs({
    event,
    github,
    maxAttempts: getMaxAttempts(outcome.maxAttempts),
  });
}

function buildForwardPayload(
  deliveryId: string,
  event: WorkflowRunEvent,
  failedJobs: ForwardPayload["failedJobs"],
  actionTaken: ActionTakenSummary,
): ForwardPayload {
  const run = event.workflow_run;
  return {
    deliveryId,
    repo: event.repository.full_name,
    event: "workflow_run",
    workflowName: run.name,
    runId: run.id,
    htmlUrl: run.html_url,
    runAttempt: run.run_attempt,
    branch: run.head_branch,
    pullRequestNumbers: run.pull_requests.map((pr) => pr.number),
    headSha: run.head_sha,
    conclusion: run.conclusion,
    failedJobs,
    actionTaken,
  };
}

export function anyRuleNeedsJobs(rules: RuleConfig[]): boolean {
  return rules.some(
    (r) =>
      r.match?.failedJobNameContains !== undefined ||
      r.match?.failedStepNameExact !== undefined,
  );
}