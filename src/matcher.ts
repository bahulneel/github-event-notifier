import { customEventNameMatches } from "./custom-events/patterns.js";
import { minimatch } from "minimatch";
import type {
  CustomEventDelivery,
  CustomEventFilter,
  FailedJobSummary,
  GitHubJob,
  RuleConfig,
  RuleMatchConfig,
  WorkflowRunEvent,
} from "./types.js";

export function isWorkflowRunRule(rule: RuleConfig): boolean {
  return rule.event === "workflow_run" && rule.source === undefined;
}

export function isCustomEventRule(rule: RuleConfig): boolean {
  return rule.source !== undefined;
}

export function ruleMatchesWorkflowRun(
  rule: RuleConfig,
  event: WorkflowRunEvent,
  jobs: GitHubJob[] | undefined,
): boolean {
  if (rule.event !== "workflow_run") {
    return false;
  }
  if (rule.action !== event.action) {
    return false;
  }

  const match = rule.match ?? {};
  const run = event.workflow_run;

  if (match.conclusion !== undefined && run.conclusion !== match.conclusion) {
    return false;
  }

  if (match.workflowNamePattern !== undefined) {
    const pattern = match.workflowNamePattern;
    if (!minimatch(run.name ?? "", pattern, { nocase: true })) {
      return false;
    }
  }

  const needsJobs =
    match.failedJobNameContains !== undefined ||
    match.failedStepNameExact !== undefined;

  if (!needsJobs) {
    return true;
  }

  if (!jobs) {
    return false;
  }

  return workflowHasMatchingFailure(jobs, match);
}

export function summarizeFailedJobs(jobs: GitHubJob[]): FailedJobSummary[] {
  const failed: FailedJobSummary[] = [];
  for (const job of jobs) {
    if (job.conclusion !== "failure") {
      continue;
    }
    const failedSteps =
      job.steps
        ?.filter((s) => s.conclusion === "failure")
        .map((s) => ({ name: s.name, number: s.number })) ?? [];
    failed.push({ id: job.id, name: job.name, failedSteps });
  }
  return failed;
}

function workflowHasMatchingFailure(
  jobs: GitHubJob[],
  match: RuleMatchConfig,
): boolean {
  for (const job of jobs) {
    if (job.conclusion !== "failure") {
      continue;
    }
    if (
      match.failedJobNameContains !== undefined &&
      !job.name.includes(match.failedJobNameContains)
    ) {
      continue;
    }
    if (match.failedStepNameExact !== undefined) {
      const stepMatch = job.steps?.some(
        (s) =>
          s.conclusion === "failure" && s.name === match.failedStepNameExact,
      );
      if (!stepMatch) {
        continue;
      }
    }
    return true;
  }
  return false;
}

export function ruleMatchesCustomEvent(
  rule: RuleConfig,
  delivery: CustomEventDelivery,
): boolean {
  if (!isCustomEventRule(rule)) {
    return false;
  }
  if (rule.source !== delivery.source) {
    return false;
  }
  if (!customEventNameMatches(rule.event, delivery.event)) {
    return false;
  }
  return payloadMatchesFilter(delivery.payload, rule.filter);
}

function payloadMatchesFilter(
  payload: Record<string, unknown>,
  filter: CustomEventFilter | undefined,
): boolean {
  if (!filter || Object.keys(filter).length === 0) {
    return true;
  }
  for (const [key, expected] of Object.entries(filter)) {
    if (!(key in payload)) {
      return false;
    }
    const actual = payload[key];
    if (actual !== expected) {
      return false;
    }
  }
  return true;
}