import type { PromptPlaceholderName } from "./render.js";
import { PLACEHOLDER_SPECS_FOR_VALIDATION, PROMPT_PLACEHOLDER_NAMES } from "./render.js";

const TEMPLATE_PLACEHOLDER = /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g;

export function listTemplatePlaceholderNames(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(TEMPLATE_PLACEHOLDER)) {
    const name = match[1];
    if (name) {
      found.add(name);
    }
  }
  return [...found].sort();
}

export function validatePromptTemplateDefinitions(
  template: string,
): string[] {
  const errors: string[] = [];
  const declared = new Set<string>(PROMPT_PLACEHOLDER_NAMES);

  for (const name of listTemplatePlaceholderNames(template)) {
    if (!declared.has(name)) {
      errors.push(`undeclared placeholder: ${name}`);
      continue;
    }
    const spec =
      PLACEHOLDER_SPECS_FOR_VALIDATION[name as PromptPlaceholderName];
    if (!spec?.accepted.trim()) {
      errors.push(`missing accepted description: ${name}`);
    }
  }

  for (const name of PROMPT_PLACEHOLDER_NAMES) {
    if (!PLACEHOLDER_SPECS_FOR_VALIDATION[name].accepted.trim()) {
      errors.push(`missing accepted description: ${name}`);
    }
  }

  return errors;
}