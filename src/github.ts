import type { GitHubClient, GitHubJob, GitHubWorkflowRun } from "./types.js";

const GITHUB_API = "https://api.github.com";

export function createGitHubClient(token: string): GitHubClient {
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };

  return {
    async getWorkflowRun(owner, repo, runId) {
      const res = await fetch(
        `${GITHUB_API}/repos/${owner}/${repo}/actions/runs/${runId}`,
        { headers },
      );
      if (!res.ok) {
        throw new Error(
          `GitHub getWorkflowRun failed: ${res.status} ${await res.text()}`,
        );
      }
      return (await res.json()) as GitHubWorkflowRun;
    },

    async getWorkflowRunJobs(owner, repo, runId) {
      const jobs: GitHubJob[] = [];
      let page = 1;
      for (;;) {
        const res = await fetch(
          `${GITHUB_API}/repos/${owner}/${repo}/actions/runs/${runId}/jobs?per_page=100&page=${page}`,
          { headers },
        );
        if (!res.ok) {
          throw new Error(
            `GitHub getWorkflowRunJobs failed: ${res.status} ${await res.text()}`,
          );
        }
        const body = (await res.json()) as { jobs: GitHubJob[] };
        jobs.push(...body.jobs);
        if (body.jobs.length < 100) {
          break;
        }
        page += 1;
      }
      return jobs;
    },

    async rerunFailedJobs(owner, repo, runId) {
      const res = await fetch(
        `${GITHUB_API}/repos/${owner}/${repo}/actions/runs/${runId}/rerun-failed-jobs`,
        { method: "POST", headers },
      );
      if (!res.ok) {
        throw new Error(
          `GitHub rerunFailedJobs failed: ${res.status} ${await res.text()}`,
        );
      }
    },

    async getPullRequest(owner, repo, pullNumber) {
      const res = await fetch(
        `${GITHUB_API}/repos/${owner}/${repo}/pulls/${pullNumber}`,
        { headers },
      );
      if (!res.ok) {
        throw new Error(
          `GitHub getPullRequest failed: ${res.status} ${await res.text()}`,
        );
      }
      const body = (await res.json()) as { state: string; merged: boolean };
      return { state: body.state, merged: body.merged };
    },
  };
}