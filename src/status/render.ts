import type { GlobalStatusData } from "./aggregate.js";
import type { StatusRepresentation } from "./negotiate.js";

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatDeliveryHealthSummary(
  data: GlobalStatusData,
): string[] {
  const dh =
    data.config.deliveryHealth ??
    null;
  if (!dh && !data.config.subscriptionsApiEnabled) {
    return [
      "Runtime subscriptions API is not enabled in operator config (no `subscriptions` block).",
    ];
  }
  const s = dh!;
  return [
    `Endpoint failures disable after ${s.endpointMaxConsecutiveFailures} consecutive failures (categories: 301, 308, 401, 403, 404, 405).`,
    `Rejected client errors disable after ${s.rejectedMaxConsecutiveFailures} consecutive failures (400, 413, 415, 422, and other 4xx not treated as endpoint).`,
    `Transient failures disable after ${s.transientMaxConsecutiveFailures} consecutive failures and a streak spanning at least ${s.transientMinFailureSpanSeconds}s (5xx, timeouts, DNS, most 3xx).`,
    `408/429 set retryAfterUntil from Retry-After (capped at ${s.maxRetryAfterSeconds}s). 410 Gone deletes the subscription.`,
    s.forwardHostAllowlistConfigured
      ? "Forward URL host allowlist is configured."
      : "No forward URL host allowlist (only https required).",
  ];
}

const ROUTES_TABLE: Array<{
  method: string;
  path: string;
  auth: string;
  description: string;
}> = [
  {
    method: "GET",
    path: "/",
    auth: "None",
    description: "Service status and usage (this page).",
  },
  {
    method: "GET",
    path: "/prompt",
    auth: "None",
    description: "Agent instruction template (markdown or ?format=json).",
  },
  {
    method: "POST",
    path: "/",
    auth: "GitHub HMAC",
    description: "GitHub workflow_run webhook deliveries.",
  },
  {
    method: "POST",
    path: "/events/{source}",
    auth: "Registrant API key",
    description: "Custom event ingress from registered producers.",
  },
  {
    method: "PUT",
    path: "/subscriptions/{label}",
    auth: "Registrant API key",
    description: "Create or replace a forward subscription.",
  },
  {
    method: "PATCH",
    path: "/subscriptions/{label}",
    auth: "Registrant API key",
    description: "Partial update on an existing subscription.",
  },
  {
    method: "GET",
    path: "/subscriptions",
    auth: "Registrant API key",
    description: "List subscriptions visible to the registrant.",
  },
  {
    method: "GET",
    path: "/subscriptions/{label}",
    auth: "Registrant API key",
    description: "Get one subscription.",
  },
  {
    method: "DELETE",
    path: "/subscriptions/{label}",
    auth: "Registrant API key",
    description: "Delete a subscription.",
  },
];

function usageIntro(data: GlobalStatusData): string[] {
  return [
    `${data.service.name} is a public GitHub webhook receiver on AWS Lambda (function URL). It verifies deliveries, deduplicates, matches static YAML rules and optional agent-registered subscriptions, may rerun failed jobs for configured static rules, and forwards JSON to HTTPS webhooks.`,
    "Representations: send Accept: text/html (browsers), text/plain (terminals), or application/json. Query ?format=html|text|json overrides Accept. When Accept is absent or */*, the default is text/plain.",
    "Agent-facing instructions: GET /prompt and GET /prompt?format=json (unauthenticated).",
  ];
}

export function renderStatusJson(data: GlobalStatusData): string {
  const payload = {
    service: data.service,
    runtime: data.runtime,
    config: {
      allowlistPatterns: data.config.allowlistPatterns,
      staticRuleCount: data.config.staticRuleCount,
      subscriptionsApiEnabled: data.config.subscriptionsApiEnabled,
      deliveryHealth: data.config.deliveryHealth,
    },
    subscriptions: data.subscriptions,
    components: data.components,
    usage: {
      summary: usageIntro(data),
      routes: ROUTES_TABLE,
      deliveryHealthRules: formatDeliveryHealthSummary(data),
      agentPromptPaths: ["/prompt", "/prompt?format=json"],
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function renderStatusText(data: GlobalStatusData): string {
  const lines: string[] = [];
  lines.push(`${data.service.name} ${data.service.version}`);
  if (data.service.commit) {
    lines.push(`Commit: ${data.service.commit}`);
  }
  lines.push("");
  lines.push("== Status ==");
  lines.push(`Uptime (this instance): ${data.runtime.uptimeSeconds}s`);
  lines.push(
    `Last webhook received (this instance): ${data.runtime.lastWebhookReceivedAt ?? "—"}`,
  );
  lines.push(
    `Last successful delivery (this instance): ${data.runtime.lastSuccessfulDeliveryAt ?? "—"}`,
  );
  lines.push(`Allowlist patterns: ${data.config.allowlistPatterns.join(", ")}`);
  lines.push(`Static rules: ${data.config.staticRuleCount}`);
  lines.push(
    `Subscriptions API: ${data.config.subscriptionsApiEnabled ? "enabled" : "disabled"}`,
  );
  if (data.subscriptions) {
    lines.push(
      `Subscriptions: ${data.subscriptions.total} total, ${data.subscriptions.active} active, ${data.subscriptions.disabled} disabled`,
    );
    lines.push(
      `  Active by streak: healthy=${data.subscriptions.activeByStreakWorstCategory.healthy}, endpoint=${data.subscriptions.activeByStreakWorstCategory.endpoint}, rejected=${data.subscriptions.activeByStreakWorstCategory.rejected}, transient=${data.subscriptions.activeByStreakWorstCategory.transient}`,
    );
    lines.push(
      `  Disabled by category: endpoint=${data.subscriptions.disabledByCategory.endpoint}, rejected=${data.subscriptions.disabledByCategory.rejected}, transient=${data.subscriptions.disabledByCategory.transient}`,
    );
  }
  lines.push(
    `Components: config=${data.components.configLoaded ? "ok" : "error"}, dynamodb_subscriptions=${data.components.dynamodbSubscriptionsReachable}`,
  );
  lines.push("");
  lines.push("== How to use ==");
  for (const line of usageIntro(data)) {
    lines.push(line);
  }
  lines.push("");
  lines.push("Routes:");
  for (const r of ROUTES_TABLE) {
    lines.push(
      `  ${r.method.padEnd(6)} ${r.path.padEnd(28)} [${r.auth}] ${r.description}`,
    );
  }
  lines.push("");
  lines.push("Delivery health (registered subscriptions):");
  for (const line of formatDeliveryHealthSummary(data)) {
    lines.push(`  - ${line}`);
  }
  lines.push("");
  lines.push("Agent prompt: /prompt  |  /prompt?format=json");
  return lines.join("\n");
}

export function renderStatusHtml(data: GlobalStatusData): string {
  const allowlist = data.config.allowlistPatterns
    .map((p) => `<li><code>${escapeHtml(p)}</code></li>`)
    .join("");
  const subBlock =
    data.subscriptions === null
      ? "<p>Subscriptions store not queried (API disabled or unreachable).</p>"
      : `<ul>
  <li>Total: ${data.subscriptions.total}</li>
  <li>Active: ${data.subscriptions.active}</li>
  <li>Disabled: ${data.subscriptions.disabled}</li>
  <li>Active streak health: healthy ${data.subscriptions.activeByStreakWorstCategory.healthy}, endpoint ${data.subscriptions.activeByStreakWorstCategory.endpoint}, rejected ${data.subscriptions.activeByStreakWorstCategory.rejected}, transient ${data.subscriptions.activeByStreakWorstCategory.transient}</li>
  <li>Disabled by category: endpoint ${data.subscriptions.disabledByCategory.endpoint}, rejected ${data.subscriptions.disabledByCategory.rejected}, transient ${data.subscriptions.disabledByCategory.transient}</li>
</ul>`;

  const routesRows = ROUTES_TABLE.map(
    (r) =>
      `<tr><td><code>${escapeHtml(r.method)}</code></td><td><code>${escapeHtml(r.path)}</code></td><td>${escapeHtml(r.auth)}</td><td>${escapeHtml(r.description)}</td></tr>`,
  ).join("");

  const dhLines = formatDeliveryHealthSummary(data)
    .map((l) => `<li>${escapeHtml(l)}</li>`)
    .join("");

  const commitLine = data.service.commit
    ? `<p>Commit: <code>${escapeHtml(data.service.commit)}</code></p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(data.service.name)}</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
    body { max-width: 52rem; margin: 2rem auto; padding: 0 1rem; }
    h1, h2 { line-height: 1.2; }
    table { border-collapse: collapse; width: 100%; font-size: 0.95rem; }
    th, td { border: 1px solid #8884; padding: 0.35rem 0.5rem; text-align: left; vertical-align: top; }
    th { background: #8881; }
    code { font-size: 0.9em; }
    .muted { opacity: 0.85; font-size: 0.95rem; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(data.service.name)} <span class="muted">v${escapeHtml(data.service.version)}</span></h1>
    ${commitLine}
    <p class="muted">Public status for this Lambda function URL. Values marked “this instance” are per warm container only.</p>
  </header>
  <section>
    <h2>Status</h2>
    <ul>
      <li>Uptime (this instance): ${data.runtime.uptimeSeconds}s</li>
      <li>Last webhook received (this instance): ${escapeHtml(data.runtime.lastWebhookReceivedAt ?? "—")}</li>
      <li>Last successful delivery (this instance): ${escapeHtml(data.runtime.lastSuccessfulDeliveryAt ?? "—")}</li>
      <li>Static rules: ${data.config.staticRuleCount}</li>
      <li>Subscriptions API: ${data.config.subscriptionsApiEnabled ? "enabled" : "disabled"}</li>
    </ul>
    <p>Repository allowlist patterns:</p>
    <ul>${allowlist}</ul>
    <h3>Subscriptions (aggregate)</h3>
    ${subBlock}
    <h3>Components</h3>
    <ul>
      <li>Config loaded: ${data.components.configLoaded ? "yes" : "no"}</li>
      <li>DynamoDB subscriptions table: ${escapeHtml(String(data.components.dynamodbSubscriptionsReachable))}</li>
    </ul>
  </section>
  <section>
    <h2>How to use</h2>
    ${usageIntro(data).map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
    <p>Agent instructions: <a href="/prompt">/prompt</a> · <a href="/prompt?format=json">/prompt?format=json</a></p>
    <h3>Routes</h3>
    <table>
      <thead><tr><th>Method</th><th>Path</th><th>Auth</th><th>Description</th></tr></thead>
      <tbody>${routesRows}</tbody>
    </table>
    <h3>Delivery health (registered subscriptions)</h3>
    <ul>${dhLines}</ul>
    <p class="muted">Content negotiation: <code>Accept</code> or <code>?format=html|text|json</code>. Default for <code>*/*</code> is plain text.</p>
  </section>
</body>
</html>`;
}

export function renderStatusBody(
  data: GlobalStatusData,
  representation: StatusRepresentation,
): string {
  switch (representation) {
    case "json":
      return renderStatusJson(data);
    case "text":
      return renderStatusText(data);
    case "html":
      return renderStatusHtml(data);
    default: {
      const _exhaustive: never = representation;
      return _exhaustive;
    }
  }
}