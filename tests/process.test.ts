import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseConfigYaml } from "../src/config.js";
import { processWorkflowRun } from "../src/process.js";
import { createMapSecretResolver } from "../src/secrets.js";
import type { GitHubClient, GitHubJob, WorkflowRunEvent } from "../src/types.js";

const event = JSON.parse(
  readFileSync("tests/fixtures/workflow-run-failure.json", "utf8"),
) as WorkflowRunEvent;
const jobs = (
  JSON.parse(
    readFileSync("tests/fixtures/workflow-run-jobs-spot-failure.json", "utf8"),
  ) as { jobs: GitHubJob[] }
).jobs;

describe("processWorkflowRun", () => {
  it("forwards once per matching rule with forward outcomes", async () => {
    const config = parseConfigYaml(
      readFileSync("config.example.yaml", "utf8"),
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, text: async () => "" });
    vi.stubGlobal("fetch", fetchMock);

    const github: GitHubClient = {
      getWorkflowRun: vi.fn().mockResolvedValue(event.workflow_run),
      getWorkflowRunJobs: vi.fn().mockResolvedValue(jobs),
      rerunFailedJobs: vi.fn().mockResolvedValue(undefined),
      getPullRequest: vi
        .fn()
        .mockResolvedValue({ state: "open", merged: false }),
    };

    const result = await processWorkflowRun("delivery-1", event, {
      config,
      github,
      resolveSecret: createMapSecretResolver({
        "github-event-notifier/forward/mergeops": "forward-secret",
      }).getSecretString,
    });

    expect(result.matchedRules).toEqual([
      "forward-all-workflow-failures",
      "spot-runner-launch-failure-rerun",
    ]);
    expect(result.forwards).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const firstBody = JSON.parse(
      (fetchMock.mock.calls[0]?.[1] as { body: string }).body,
    );
    expect(firstBody.actionTaken.requested).toBe(true);
    expect(firstBody.failedJobs[0]?.failedSteps[0]?.name).toBe(
      "Fail when all spot launch attempts failed",
    );

    vi.unstubAllGlobals();
  });
});