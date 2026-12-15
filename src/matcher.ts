import { minimatch } from "minimatch";
import type {
  FailedJobSummary,
  GitHubJob,
  RuleConfig,
  RuleMatchConfig,
  WorkflowRunEvent,
} from "./types.js";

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