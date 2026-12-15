import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseConfigYaml } from "../../src/config.js";
import { processWorkflowRun } from "../../src/process.js";
import { registeredRecordsToRules } from "../../src/subscriptions/registered-rules.js";
import { buildSubscriptionRecord } from "../../src/subscriptions/store.js";
import { createMapSecretResolver } from "../../src/secrets.js";
import type { GitHubClient, GitHubJob, WorkflowRunEvent } from "../../src/types.js";

const event = JSON.parse(
  readFileSync("tests/fixtures/workflow-run-failure.json", "utf8"),
) as WorkflowRunEvent;

describe("mixed static and registered rules", () => {
  it("matches registered rules and dedupes forwards per URL", async () => {
    const config = parseConfigYaml(`
allowlist: ["your-org/example-repo"]
webhookSecrets:
  "*": { secretId: "w" }
github:
  tokenSecretId: "g"
rules:
  - name: static-forward
    event: workflow_run
    action: completed
    match:
      conclusion: failure
    outcomes:
      - forward:
          url: "https://shared-target.example/hook"
          secretId: "f"
subscriptions:
  registrants:
    - id: a
      keyHash: "x"
      allowedLabelPrefixes: ["ci-"]
`);
    const sharedUrl = "https://shared-target.example/hook";
    const record = buildSubscriptionRecord({
      label: "ci-agent-hook",
      forwardUrl: sharedUrl,
      event: "workflow_run",
      action: "completed",
      match: { conclusion: "failure" },
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      registrantId: "a",
      registeredAt: Math.floor(Date.now() / 1000),
    });
    const extraRules = registeredRecordsToRules(
      [record],
      event.repository.full_name,
    );

    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, text: async () => "" });
    vi.stubGlobal("fetch", fetchMock);

    const github: GitHubClient = {
      getWorkflowRun: vi.fn(),
      getWorkflowRunJobs: vi.fn().mockResolvedValue([] as GitHubJob[]),
      rerunFailedJobs: vi.fn(),
      getPullRequest: vi.fn(),
    };

    const result = await processWorkflowRun("d1", event, {
      config,
      github,
      resolveSecret: createMapSecretResolver({ f: "sec" }).getSecretString,
      extraRules,
    });

    expect(result.matchedRules).toContain("static-forward");
    expect(result.matchedRules).toContain("registered:ci-agent-hook");
    expect(result.forwards).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("ignores expired registered rules", () => {
    const record = buildSubscriptionRecord({
      label: "ci-expired",
      forwardUrl: "https://agent.example/h",
      event: "workflow_run",
      action: "completed",
      expiresAt: 1,
      registrantId: "a",
      registeredAt: 1,
    });
    const rules = registeredRecordsToRules([record], "org/repo", 99999);
    expect(rules).toHaveLength(0);
  });
});