import { isRepoAllowlisted } from "../config.js";
import type {
  AppConfig,
  ForwardOutcomeConfig,
  RegisteredSubscriptionBody,
  RuleMatchConfig,
  SubscriptionsConfig,
} from "../types.js";

const LABEL_PATTERN = /^[a-z0-9][a-z0-9-]{0,126}[a-z0-9]$/;

export function isValidSubscriptionLabel(label: string): boolean {
  if (label.length < 2 || label.length > 128) {
    return false;
  }
  return LABEL_PATTERN.test(label);
}

export function validateForwardUrl(
  url: string,
  subscriptions: SubscriptionsConfig,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") {
    return false;
  }
  const allowlist = subscriptions.forwardHostAllowlist;
  if (!allowlist || allowlist.length === 0) {
    return true;
  }
  const host = parsed.hostname.toLowerCase();
  return allowlist.some((pattern) => hostMatchesPattern(host, pattern));
}

function hostMatchesPattern(host: string, pattern: string): boolean {
  const p = pattern.toLowerCase();
  if (p.startsWith("*.")) {
    const suffix = p.slice(1);
    return host.endsWith(suffix) || host === p.slice(2);
  }
  return host === p;
}

export function validateRepoPatterns(
  repos: string[] | undefined,
  allowlist: string[],
): boolean {
  if (!repos || repos.length === 0) {
    return true;
  }
  for (const repoPattern of repos) {
    if (!patternWithinAllowlist(repoPattern, allowlist)) {
      return false;
    }
  }
  return true;
}

/** Every repo matching `pattern` must also match at least one allowlist glob. */
function patternWithinAllowlist(pattern: string, allowlist: string[]): boolean {
  const samples = exampleReposForPattern(pattern);
  return samples.every((sample) => isRepoAllowlisted(sample, allowlist));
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

export function normalizeSubscriptionBody(
  body: RegisteredSubscriptionBody,
): {
  forward: ForwardOutcomeConfig;
  event: string;
  action: string;
  match: RuleMatchConfig;
  repos?: string[];
} | null {
  if (!body.forward?.url || typeof body.forward.url !== "string") {
    return null;
  }
  if (typeof body.event !== "string" || typeof body.action !== "string") {
    return null;
  }
  if (body.event !== "workflow_run") {
    return null;
  }
  const match = body.match ?? {};
  if (body.repos !== undefined) {
    if (!Array.isArray(body.repos) || body.repos.some((r) => typeof r !== "string")) {
      return null;
    }
  }
  return {
    forward: {
      url: body.forward.url,
      secretId: body.forward.secretId,
      signatureHeader: body.forward.signatureHeader,
    },
    event: body.event,
    action: body.action,
    match,
    repos: body.repos,
  };
}

export function resolveSubscriptionTtlSeconds(
  requested: number | undefined,
  subscriptions: SubscriptionsConfig,
): number {
  const defaultTtl =
    subscriptions.defaultTtlSeconds ?? 7 * 24 * 60 * 60;
  const maxTtl = subscriptions.maxTtlSeconds ?? defaultTtl;
  const ttl = requested ?? defaultTtl;
  return Math.min(Math.max(1, ttl), maxTtl);
}

export function subscriptionAppliesToRepo(
  repos: string[] | undefined,
  fullName: string,
): boolean {
  if (!repos || repos.length === 0) {
    return true;
  }
  return isRepoAllowlisted(fullName, repos);
}

export function validateSubscriptionRegistration(
  config: AppConfig,
  normalized: NonNullable<ReturnType<typeof normalizeSubscriptionBody>>,
  subscriptions: SubscriptionsConfig,
): boolean {
  if (!validateForwardUrl(normalized.forward.url, subscriptions)) {
    return false;
  }
  if (!validateRepoPatterns(normalized.repos, config.allowlist)) {
    return false;
  }
  return true;
}