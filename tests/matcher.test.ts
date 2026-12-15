import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfigYaml } from "../src/config.js";
import { ruleMatchesWorkflowRun, summarizeFailedJobs } from "../src/matcher.js";
import type { GitHubJob, WorkflowRunEvent } from "../src/types.js";

const event = JSON.parse(
  readFileSync("tests/fixtures/workflow-run-failure.json", "utf8"),
) as WorkflowRunEvent;
const jobsFixture = JSON.parse(
  readFileSync("tests/fixtures/workflow-run-jobs-spot-failure.json", "utf8"),
) as { jobs: GitHubJob[] };

describe("ruleMatchesWorkflowRun", () => {
  const config = parseConfigYaml(
    readFileSync("config.example.yaml", "utf8"),
  );

  it("matches forward-all-workflow-failures on completed failure", () => {
    const rule = config.rules[0]!;
    expect(ruleMatchesWorkflowRun(rule, event, undefined)).toBe(true);
  });

  it("matches spot rule only when job and exact step failure present", () => {
    const rule = config.rules[1]!;
    expect(ruleMatchesWorkflowRun(rule, event, undefined)).toBe(false);
    expect(ruleMatchesWorkflowRun(rule, event, jobsFixture.jobs)).toBe(true);
  });

  it("does not match spot rule when step name differs (avoids false spot detection)", () => {
    const rule = config.rules[1]!;
    const wrongStepJob: GitHubJob[] = [
      {
        ...jobsFixture.jobs[0]!,
        steps: [
          {
            name: "Unhandled script error",
            conclusion: "failure",
            status: "completed",
            number: 2,
          },
        ],
      },
    ];
    expect(ruleMatchesWorkflowRun(rule, event, wrongStepJob)).toBe(false);
  });
});

describe("summarizeFailedJobs", () => {
  it("lists failed steps under failed jobs", () => {
    const summary = summarizeFailedJobs(jobsFixture.jobs);
    expect(summary).toHaveLength(1);
    expect(summary[0]?.name).toContain("Start EC2 self-hosted runner");
    expect(summary[0]?.failedSteps[0]?.name).toBe(
      "Fail when all spot launch attempts failed",
    );
  });
});