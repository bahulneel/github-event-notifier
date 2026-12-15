import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { buildAgentPromptResponse } from "./render.js";

export function handleAgentPromptRequest(
  event: APIGatewayProxyEventV2,
): APIGatewayProxyResultV2 {
  const { prompt, placeholders, invalidKeys } = buildAgentPromptResponse(event);
  if (invalidKeys.length > 0) {
    return {
      statusCode: 400,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        error: "invalid query parameters",
        invalidKeys,
      }),
    };
  }

  const format = event.queryStringParameters?.format?.toLowerCase();
  if (format === "json") {
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, placeholders }),
    };
  }

  return {
    statusCode: 200,
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
    body: prompt,
  };
}