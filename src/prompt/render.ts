import type { APIGatewayProxyEventV2 } from "aws-lambda";
import templateSource from "../../prompt/agent-instructions.md";

export const PROMPT_PLACEHOLDER_NAMES = [
  "baseUrl",
  "label",
  "webhookUrl",
  "repoPattern",
  "events",
  "workflowAction",
  "forwardSecretIdRef",
  "forwardSignatureHeader",
  "agentName",
  "labelPrefix",
] as const;

export type PromptPlaceholderName = (typeof PROMPT_PLACEHOLDER_NAMES)[number];

export type PromptPlaceholderMeta = {
  supplied: boolean;
  value: string | null;
  accepted: string;
};

const PLACEHOLDER_SPECS: Record<
  PromptPlaceholderName,
  { accepted: string; queryParam: PromptPlaceholderName }
> = {
  baseUrl: {
    queryParam: "baseUrl",
    accepted:
      "HTTPS base URL of this notifier (function URL), no trailing slash. Example: https://example.lambda-url.region.on.aws.",
  },
  label: {
    queryParam: "label",
    accepted:
      "Stable subscription label (2–128 chars, lowercase letters, digits, hyphens; must start and end with alphanumeric).",
  },
  webhookUrl: {
    queryParam: "webhookUrl",
    accepted:
      "Your agent HTTPS endpoint that receives forwarded JSON (must use https scheme).",
  },
  repoPattern: {
    queryParam: "repoPattern",
    accepted:
      "Glob pattern for GitHub repos (case-insensitive), e.g. your-org/* or your-org/service-*. Must stay within the operator allowlist.",
  },
  events: {
    queryParam: "events",
    accepted:
      "GitHub webhook event type for the subscription filter. Supported value today: workflow_run.",
  },
  workflowAction: {
    queryParam: "workflowAction",
    accepted:
      "GitHub payload action to match (workflow_run uses completed). Example: completed.",
  },
  forwardSecretIdRef: {
    queryParam: "forwardSecretIdRef",
    accepted:
      "Secrets Manager secret **name** (not the secret value) used to sign forwards to your webhook. Example: github-event-notifier/forward/your-hook.",
  },
  forwardSignatureHeader: {
    queryParam: "forwardSignatureHeader",
    accepted:
      "HTTP header name carrying the outbound HMAC signature. Example: X-Notifier-Signature.",
  },
  agentName: {
    queryParam: "agentName",
    accepted: "Display name for the agent in this prompt.",
  },
  labelPrefix: {
    queryParam: "labelPrefix",
    accepted:
      "Label prefix your registrant is allowed to manage (must match operator config).",
  },
};

/** Exported for template validation tests. */
export const PLACEHOLDER_SPECS_FOR_VALIDATION: Record<
  PromptPlaceholderName,
  { accepted: string }
> = Object.fromEntries(
  PROMPT_PLACEHOLDER_NAMES.map((name) => [
    name,
    { accepted: PLACEHOLDER_SPECS[name].accepted },
  ]),
) as Record<PromptPlaceholderName, { accepted: string }>;

const VALUE_MAX_LENGTH = 512;

const PLACEHOLDER_IN_TEXT = /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g;

export function normalizePromptPath(rawPath: string): string {
  if (!rawPath || rawPath === "") {
    return "/";
  }
  return rawPath.endsWith("/") && rawPath.length > 1
    ? rawPath.slice(0, -1)
    : rawPath;
}

export function isPromptRequest(method: string, rawPath: string): boolean {
  return (
    method.toUpperCase() === "GET" &&
    normalizePromptPath(rawPath) === "/prompt"
  );
}

function containsDisallowedControlChars(value: string): boolean {
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      return true;
    }
  }
  return false;
}

export function sanitizePlaceholderValue(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > VALUE_MAX_LENGTH) {
    return null;
  }
  if (trimmed.includes("{{") || trimmed.includes("}}")) {
    return null;
  }
  if (containsDisallowedControlChars(trimmed)) {
    return null;
  }
  return trimmed;
}

export function visiblePlaceholderMarker(name: PromptPlaceholderName): string {
  return `<${name}>[^${name}]`;
}

function isAllowedQueryKey(key: string): key is PromptPlaceholderName {
  return (PROMPT_PLACEHOLDER_NAMES as readonly string[]).includes(key);
}

function metaFor(
  name: PromptPlaceholderName,
  supplied: boolean,
  value: string | null,
): PromptPlaceholderMeta {
  return {
    supplied,
    value,
    accepted: PLACEHOLDER_SPECS[name].accepted,
  };
}

export function parsePromptQuery(
  query: Record<string, string | undefined> | undefined,
): {
  meta: Record<PromptPlaceholderName, PromptPlaceholderMeta>;
  invalidKeys: string[];
} {
  const invalidKeys: string[] = [];
  const suppliedValues: Partial<Record<PromptPlaceholderName, string>> = {};

  if (query) {
    for (const [key, raw] of Object.entries(query)) {
      if (key === "format") {
        continue;
      }
      if (!isAllowedQueryKey(key)) {
        invalidKeys.push(key);
        continue;
      }
      if (raw === undefined) {
        continue;
      }
      const safe = sanitizePlaceholderValue(raw);
      if (safe === null) {
        invalidKeys.push(key);
        continue;
      }
      suppliedValues[key] = safe;
    }
  }

  const meta = {} as Record<PromptPlaceholderName, PromptPlaceholderMeta>;
  for (const name of PROMPT_PLACEHOLDER_NAMES) {
    const value = suppliedValues[name] ?? null;
    meta[name] = metaFor(name, value !== null, value);
  }

  return { meta, invalidKeys };
}

export function renderAgentPromptBody(
  template: string,
  meta: Record<PromptPlaceholderName, PromptPlaceholderMeta>,
): string {
  return template.replace(PLACEHOLDER_IN_TEXT, (match, name: string) => {
    if (!(PROMPT_PLACEHOLDER_NAMES as readonly string[]).includes(name)) {
      return match;
    }
    const key = name as PromptPlaceholderName;
    const entry = meta[key];
    if (entry.supplied && entry.value) {
      return entry.value;
    }
    return visiblePlaceholderMarker(key);
  });
}

export function renderPromptFootnotes(
  meta: Record<PromptPlaceholderName, PromptPlaceholderMeta>,
): string {
  const lines: string[] = [];
  for (const name of PROMPT_PLACEHOLDER_NAMES) {
    const entry = meta[name];
    if (entry.supplied) {
      continue;
    }
    const param = PLACEHOLDER_SPECS[name].queryParam;
    lines.push(`[^${name}]: Query parameter \`${param}\`: ${entry.accepted}`);
  }
  if (lines.length === 0) {
    return "";
  }
  return `---\n\n${lines.join("\n")}`;
}

export function renderAgentPrompt(
  template: string,
  meta: Record<PromptPlaceholderName, PromptPlaceholderMeta>,
): string {
  const body = renderAgentPromptBody(template, meta);
  const footnotes = renderPromptFootnotes(meta);
  return footnotes ? `${body}\n\n${footnotes}` : body;
}

export function buildAgentPromptResponse(
  event: APIGatewayProxyEventV2,
): {
  prompt: string;
  placeholders: Record<PromptPlaceholderName, PromptPlaceholderMeta>;
  invalidKeys: string[];
} {
  const { meta, invalidKeys } = parsePromptQuery(event.queryStringParameters);
  const prompt = renderAgentPrompt(templateSource, meta);
  return { prompt, placeholders: meta, invalidKeys };
}

export function getPromptTemplateForTests(): string {
  return templateSource;
}