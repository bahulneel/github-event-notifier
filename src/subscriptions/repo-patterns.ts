import { minimatch } from "minimatch";
import { isRepoAllowlisted } from "../config.js";

export const MAX_REPO_PATTERNS = 20;
export const MAX_REPO_PATTERN_LENGTH = 128;

const UNSAFE_ALLOWLIST_GLOBS = new Set(["*", "*/*"]);

export function normalizeRepoPatternList(
  repos: string[] | undefined,
  repoPatterns: string[] | undefined,
): string[] | undefined {
  if (repoPatterns !== undefined) {
    return repoPatterns;
  }
  return repos;
}

export function isValidRepoPatternSyntax(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_REPO_PATTERN_LENGTH) {
    return false;
  }
  if (trimmed === "*") {
    return false;
  }
  if (!trimmed.includes("/")) {
    return false;
  }
  const slashCount = (trimmed.match(/\//g) ?? []).length;
  if (slashCount > 1) {
    return false;
  }
  return true;
}

export function isAllowlistEntryOverlyBroad(entry: string): boolean {
  const normalized = entry.trim().toLowerCase();
  return UNSAFE_ALLOWLIST_GLOBS.has(normalized);
}

export function isBroadSubscriptionPattern(pattern: string): boolean {
  return pattern.trim().toLowerCase() === "*/*";
}

export function broadPatternAllowedByAllowlist(
  pattern: string,
  allowlist: string[],
): boolean {
  if (!isBroadSubscriptionPattern(pattern)) {
    return true;
  }
  if (allowlist.length === 0) {
    return false;
  }
  return !allowlist.some((entry) => isAllowlistEntryOverlyBroad(entry));
}

function exampleReposForPattern(pattern: string): string[] {
  if (!pattern.includes("*")) {
    return [pattern];
  }
  const parts = pattern.split("*");
  if (parts.length === 2 && parts[0] && parts[1] === "") {
    return [`${parts[0]}sample-repo`];
  }
  if (parts.length === 2 && parts[0] === "" && parts[1]) {
    return [`sample-org/${parts[1]}`];
  }
  if (parts.length === 2) {
    return [`${parts[0]}org/${parts[1]}repo`];
  }
  return ["sample-org/sample-repo"];
}

function patternWithinAllowlist(pattern: string, allowlist: string[]): boolean {
  const samples = exampleReposForPattern(pattern);
  return samples.every((sample) => isRepoAllowlisted(sample, allowlist));
}

export function validateSubscriptionRepoPatterns(
  patterns: string[] | undefined,
  allowlist: string[],
): boolean {
  if (patterns === undefined) {
    return true;
  }
  if (patterns.length === 0) {
    return false;
  }
  if (patterns.length > MAX_REPO_PATTERNS) {
    return false;
  }
  for (const pattern of patterns) {
    if (!isValidRepoPatternSyntax(pattern)) {
      return false;
    }
    if (!broadPatternAllowedByAllowlist(pattern, allowlist)) {
      return false;
    }
    if (isBroadSubscriptionPattern(pattern)) {
      continue;
    }
    if (!patternWithinAllowlist(pattern, allowlist)) {
      return false;
    }
  }
  return true;
}

export function subscriptionMatchesRepoPattern(
  patterns: string[] | undefined,
  fullName: string,
): boolean {
  if (!patterns || patterns.length === 0) {
    return true;
  }
  return patterns.some((pattern) =>
    minimatch(fullName, pattern.trim(), {
      nocase: true,
      dot: true,
    }),
  );
}