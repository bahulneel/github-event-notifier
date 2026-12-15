export type StatusRepresentation = "html" | "text" | "json";

const FORMAT_ALIASES: Record<string, StatusRepresentation> = {
  html: "html",
  text: "text",
  plain: "text",
  json: "json",
};

export function parseFormatQueryOverride(
  raw: string | undefined,
): StatusRepresentation | "invalid" | undefined {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const key = raw.toLowerCase();
  return FORMAT_ALIASES[key] ?? "invalid";
}

/**
 * Chooses response representation.
 * `?format=` overrides Accept when valid.
 * Default without a matching Accept type: text/plain (e.g. curl default Accept).
 * Browsers typically send Accept including text/html and receive HTML.
 */
export function negotiateStatusRepresentation(
  acceptHeader: string | undefined,
  queryFormat?: string,
): StatusRepresentation | "invalid" {
  const override = parseFormatQueryOverride(queryFormat);
  if (override === "invalid") {
    return "invalid";
  }
  if (override) {
    return override;
  }

  const accept = (acceptHeader ?? "").toLowerCase();
  if (accept.includes("application/json")) {
    return "json";
  }
  if (accept.includes("text/html")) {
    return "html";
  }
  if (accept.includes("text/plain")) {
    return "text";
  }
  return "text";
}

export function contentTypeForRepresentation(
  representation: StatusRepresentation,
): string {
  switch (representation) {
    case "html":
      return "text/html; charset=utf-8";
    case "text":
      return "text/plain; charset=utf-8";
    case "json":
      return "application/json; charset=utf-8";
    default: {
      const _exhaustive: never = representation;
      return _exhaustive;
    }
  }
}