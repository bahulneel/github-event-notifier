import { describe, expect, it } from "vitest";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import {
  buildAgentPromptResponse,
  getPromptTemplateForTests,
  renderAgentPrompt,
  sanitizePlaceholderValue,
  visiblePlaceholderMarker,
} from "../src/prompt/render.js";
import { validatePromptTemplateDefinitions } from "../src/prompt/validate-template.js";

function minimalEvent(
  query?: Record<string, string>,
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: "/prompt",
    rawQueryString: "",
    headers: {},
    requestContext: {
      accountId: "0",
      apiId: "local",
      domainName: "example.lambda-url.eu-west-2.on.aws",
      http: {
        method: "GET",
        path: "/prompt",
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "test",
      },
      requestId: "req",
      routeKey: "$default",
      stage: "$default",
      time: "",
      timeEpoch: 0,
      domainPrefix: "example",
    },
    isBase64Encoded: false,
    queryStringParameters: query,
  };
}

describe("GET /prompt rendering", () => {
  it("substitutes supplied query values and marks omitted ones", () => {
    const event = minimalEvent({
      label: "ci-agent-hook",
      repoPattern: "ForMyEvent/*",
      baseUrl: "https://notifier.example",
    });
    const { prompt, placeholders } = buildAgentPromptResponse(event);
    expect(placeholders.baseUrl.supplied).toBe(true);
    expect(placeholders.label.supplied).toBe(true);
    expect(prompt).toContain("https://notifier.example");
    expect(prompt).toContain("ci-agent-hook");
    expect(prompt).toContain("ForMyEvent/*");
    expect(prompt).toContain(visiblePlaceholderMarker("webhookUrl"));
    expect(prompt).toContain("[^webhookUrl]:");
    expect(prompt).not.toContain("{{label}}");
  });

  it("includes footnotes for baseUrl when omitted like other placeholders", () => {
    const event = minimalEvent({ label: "x" });
    const { prompt, placeholders } = buildAgentPromptResponse(event);
    expect(placeholders.baseUrl.supplied).toBe(false);
    expect(placeholders.baseUrl.value).toBeNull();
    expect(prompt).toContain(visiblePlaceholderMarker("baseUrl"));
    expect(prompt).toContain("[^baseUrl]:");
    expect(prompt).toContain("[^repoPattern]:");
    expect(prompt).not.toContain("[^label]:");
  });

  it("rejects template injection in query values", () => {
    expect(sanitizePlaceholderValue("{{evil}}")).toBeNull();
    const event = minimalEvent({ label: "{{bad}}" });
    const { invalidKeys } = buildAgentPromptResponse(event);
    expect(invalidKeys).toContain("label");
  });

  it("json metadata includes accepted descriptions", () => {
    const event = minimalEvent();
    const { placeholders } = buildAgentPromptResponse(event);
    expect(placeholders.repoPattern.supplied).toBe(false);
    expect(placeholders.repoPattern.accepted).toContain("Glob pattern");
    expect(placeholders.agentName.value).toBeNull();
    expect(placeholders.workflowAction.accepted.length).toBeGreaterThan(10);
  });

  it("renders unknown template tokens unchanged", () => {
    const template = "Hello {{label}} {{unknownPlaceholder}}";
    const { placeholders } = buildAgentPromptResponse(minimalEvent({ label: "l" }));
    const out = renderAgentPrompt(template, placeholders);
    expect(out).toContain("{{unknownPlaceholder}}");
    expect(out).toContain("Hello l");
  });

  it("includes agent instructions template", () => {
    expect(getPromptTemplateForTests()).toContain(
      "PUT {{baseUrl}}/subscriptions/{{label}}",
    );
  });

  it("fails when template has undeclared placeholders or missing accepted text", () => {
    const template = getPromptTemplateForTests();
    const errors = validatePromptTemplateDefinitions(template);
    expect(errors).toEqual([]);
  });

  it("validation catches undeclared placeholders", () => {
    const errors = validatePromptTemplateDefinitions("{{label}} {{mystery}}");
    expect(errors.some((e) => e.includes("mystery"))).toBe(true);
  });
});