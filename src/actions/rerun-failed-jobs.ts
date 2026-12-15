import type {
  ActionTakenSummary,
  GitHubClient,
  GitHubWorkflowRun,
  WorkflowRunEvent,
} from "../types.js";

const DEFAULT_MAX_ATTEMPTS = 3;

export type RerunDecision = ActionTakenSummary;

export async function evaluateAndMaybeRerunFailedJobs(options: {
  event: WorkflowRunEvent;
  github: GitHubClient;
  maxAttempts: number;
}): Promise<RerunDecision> {
  const { event, github, maxAttempts } = options;
  const [owner, repo] = event.repository.full_name.split("/") as [
    string,
    string,
  ];
  const runId = event.workflow_run.id;
  const webhookAttempt = event.workflow_run.run_attempt;

  let liveRun: GitHubWorkflowRun;
  try {
    liveRun = await github.getWorkflowRun(owner, repo, runId);
  } catch {
    return skip("could not load workflow run from GitHub API");
  }

  if (liveRun.run_attempt !== webhookAttempt) {
    return skip("not the latest run attempt");
  }

  if (liveRun.status === "in_progress" || liveRun.status === "queued") {
    return skip("workflow run already in progress");
  }

  if (webhookAttempt >= maxAttempts) {
    return {
      type: "rerun-failed-jobs",
      requested: false,
      stuck: true,
      skippedReason: `run_attempt ${webhookAttempt} is at or above max ${maxAttempts}`,
    };
  }

  const prNumbers = event.workflow_run.pull_requests.map((pr) => pr.number);
  if (prNumbers.length > 0) {
    for (const n of prNumbers) {
      try {
        const pr = await github.getPullRequest(owner, repo, n);
        if (pr.state !== "open" || pr.merged) {
          return skip(`pull request #${n} is closed or merged`);
        }
      } catch {
        return skip(`could not verify pull request #${n}`);
      }
    }
  }

  try {
    await github.rerunFailedJobs(owner, repo, runId);
    return { type: "rerun-failed-jobs", requested: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return skip(`rerun API failed: ${message}`);
  }
}

function skip(reason: string): RerunDecision {
  return {
    type: "rerun-failed-jobs",
    requested: false,
    skippedReason: reason,
  };
}

export function getMaxAttempts(configured?: number): number {
  return configured ?? DEFAULT_MAX_ATTEMPTS;
}