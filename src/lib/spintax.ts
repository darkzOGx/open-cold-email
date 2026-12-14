// Keep a double-brace fallback intact when choosing a single-brace alternative.
const choices = /(?<!\{)\{([^{}]*\|[^{}]*)\}(?!\})/g;
const variable = /\{\{\s*([\w.-]+)\s*(?:\|([^{}]*))?\}\}|\{([\w.-]+)\}/g;

export function replaceSpintax(text: string, preview = false) {
  return text.replace(choices, (_, options: string) => {
    const parts = options.split("|");
    return parts[preview ? 0 : Math.floor(Math.random() * parts.length)];
  });
}

export function templateFields(text: string, includeFallbacks = false) {
  const fields = new Set<string>();
  for (const match of text.matchAll(variable)) {
    if (includeFallbacks || !match[2]?.trim()) fields.add(match[1] ?? match[3]);
  }
  return [...fields];
}

export function requiredFields(text: string) {
  return templateFields(text);
}

// The first choice is stable while editing. Contact values only enter the
// preview once, after choosing any spintax alternatives.
export function fillCopy(copy: { subject: string; body: string }, fields: Record<string, string>) {
  const fill = (text: string) => replaceVariables(replaceSpintax(text, true), fields);
  return { subject: fill(copy.subject).replace(/[\r\n]+/g, " "), body: fill(copy.body) };
}

export function fieldValue(variables: Record<string, unknown>, key: string) {
  const value = Object.hasOwn(variables, key) ? variables[key] : undefined;
  return value != null && typeof value !== "object" ? String(value).trim() : "";
}

// Single pass. A name that contains braces must never expand as another field.
export function replaceVariables(text: string, variables: Record<string, unknown>) {
  return text.replace(
    variable,
    (_, key, fallback, legacy) => fieldValue(variables, key ?? legacy) || fallback?.trim() || "",
  );
}

export function leadVariables(lead: {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
  variables?: unknown;
}): Record<string, unknown> {
  const { email, firstName, lastName, companyName, variables } = lead;
  return {
    ...(variables && typeof variables === "object" ? variables : {}),
    email,
    firstName,
    lastName,
    companyName,
  };
}
