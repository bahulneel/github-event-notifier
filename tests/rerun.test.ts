import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { evaluateAndMaybeRerunFailedJobs } from "../src/actions/rerun-failed-jobs.js";
import type {
  GitHubClient,
  GitHubWorkflowRun,
  WorkflowRunEvent,
} from "../src/types.js";

const baseEvent = JSON.parse(
  readFileSync("tests/fixtures/workflow-run-failure.json", "utf8"),
) as WorkflowRunEvent;

function mockGithub(overrides: Partial<GitHubClient>): GitHubClient {
  return {
    getWorkflowRun: vi.fn(),
    getWorkflowRunJobs: vi.fn(),
    rerunFailedJobs: vi.fn(),
    getPullRequest: vi.fn(),
    ...overrides,
  };
}

describe("evaluateAndMaybeRerunFailedJobs", () => {
  it("requests rerun when guards pass", async () => {
    const liveRun: GitHubWorkflowRun = {
      ...baseEvent.workflow_run,
      run_attempt: 1,
      status: "completed",
    };
    const rerun = vi.fn().mockResolvedValue(undefined);
    const github = mockGithub({
      getWorkflowRun: vi.fn().mockResolvedValue(liveRun),
      getPullRequest: vi.fn().mockResolvedValue({ state: "open", merged: false }),
      rerunFailedJobs: rerun,
    });

    const result = await evaluateAndMaybeRerunFailedJobs({
      event: baseEvent,
      github,
      maxAttempts: 3,
    });

    expect(result.requested).toBe(true);
    expect(rerun).toHaveBeenCalledOnce();
  });

  it("marks stuck without rerun at max attempts", async () => {
    const event: WorkflowRunEvent = {
      ...baseEvent,
      workflow_run: { ...baseEvent.workflow_run, run_attempt: 3 },
    };
    const liveRun: GitHubWorkflowRun = {
      ...event.workflow_run,
      status: "completed",
    };
    const rerun = vi.fn();
    const github = mockGithub({
      getWorkflowRun: vi.fn().mockResolvedValue(liveRun),
      rerunFailedJobs: rerun,
    });

    const result = await evaluateAndMaybeRerunFailedJobs({
      event,
      github,
      maxAttempts: 3,
    });

    expect(result.requested).toBe(false);
    expect(result.stuck).toBe(true);
    expect(rerun).not.toHaveBeenCalled();
  });

  it("skips when not latest attempt", async () => {
    const liveRun: GitHubWorkflowRun = {
      ...baseEvent.workflow_run,
      run_attempt: 2,
    };
    const github = mockGithub({
      getWorkflowRun: vi.fn().mockResolvedValue(liveRun),
    });

    const result = await evaluateAndMaybeRerunFailedJobs({
      event: baseEvent,
      github,
      maxAttempts: 3,
    });

    expect(result.requested).toBe(false);
    expect(result.skippedReason).toContain("latest");
  });

  it("skips when PR is merged", async () => {
    const liveRun: GitHubWorkflowRun = {
      ...baseEvent.workflow_run,
      run_attempt: 1,
      status: "completed",
    };
    const github = mockGithub({
      getWorkflowRun: vi.fn().mockResolvedValue(liveRun),
      getPullRequest: vi.fn().mockResolvedValue({ state: "closed", merged: true }),
    });

    const result = await evaluateAndMaybeRerunFailedJobs({
      event: baseEvent,
      github,
      maxAttempts: 3,
    });

    expect(result.requested).toBe(false);
    expect(result.skippedReason).toContain("merged");
  });
});