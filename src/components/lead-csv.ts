import Papa from "papaparse";

export type LeadEntry = {
  email: string;
  firstName?: string;
  lastName?: string;
  companyName?: string;
  reason?: string;
  variables?: Record<string, string>;
};

export function customKey(name: string) {
  return (
    /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(name) &&
    !["email", "firstName", "lastName", "companyName", "constructor", "prototype"].includes(name)
  );
}

export function customValues(input?: Record<string, string>) {
  if (!input) return;
  const entries = Object.entries(input);
  if (entries.some(([key, value]) => !customKey(key) || typeof value !== "string"))
    throw new Error("Invalid custom field. Use letters, numbers and underscores.");
  return Object.fromEntries(entries);
}

export function validEmail(email: string) {
  if (email.length > 254 || email.includes("..")) return false;
  const [local, domain, extra] = email.split("@");
  if (
    !local ||
    !domain ||
    extra !== undefined ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".")
  )
    return false;
  if (!/^[a-z\d.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)) return false;
  return (
    domain.includes(".") &&
    domain.split(".").every((part) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part))
  );
}

/** Accept either the documented column order or an email header in any position. */
export function parseLeadCsv(text: string, blocklist = false) {
  const { data, errors } = Papa.parse<string[]>(text, { delimiter: ",", skipEmptyLines: "greedy" });
  if (errors.length) throw new Error("Check for missing or misplaced quotes in the CSV.");
  if (!data.length) throw new Error("Choose a CSV with at least one email address.");

  const headers = data[0].map((cell) => cell.toLowerCase().replace(/[\s_-]/g, ""));
  const emailColumn = headers.findIndex((name) => name === "email" || name === "emailaddress");
  const address = (value?: string) =>
    value
      ?.trim()
      .replace(/^mailto:/i, "")
      .toLowerCase() ?? "";
  const hasHeader = emailColumn !== -1 && !validEmail(address(data[0][0]));
  const reason = blocklist && hasHeader ? headers.indexOf("reason") : -1;
  const first = hasHeader ? headers.indexOf("firstname") : 1;
  const last = hasHeader ? headers.indexOf("lastname") : 2;
  const company = hasHeader ? headers.findIndex((name) => name === "company" || name === "companyname") : 3;
  // Only opt-in columns are retained. A customer export can contain private notes.
  const custom =
    hasHeader && !blocklist
      ? data[0].flatMap((value, index) => {
          const raw = value.trim();
          return raw.startsWith("var:") ? [{ index, name: raw.slice(4) }] : [];
        })
      : [];
  if (custom.some((f) => !customKey(f.name)) || new Set(custom.map((f) => f.name)).size !== custom.length)
    throw new Error(
      "Give each custom field a unique name such as var:city. Start with a letter and avoid standard columns.",
    );
  if (hasHeader) data.shift();
  if (!data.length) throw new Error("The CSV contains column names only. Add at least one row.");

  const seen = new Set<string>();
  const entries: LeadEntry[] = [];
  let invalid = 0;
  let duplicates = 0;
  for (const row of data) {
    const email = address(row[hasHeader ? emailColumn : 0]);
    if (!validEmail(email)) {
      invalid++;
      continue;
    }
    if (seen.has(email)) {
      duplicates++;
      continue;
    }
    seen.add(email);
    entries.push({
      email,
      firstName: row[first]?.trim() || undefined,
      lastName: row[last]?.trim() || undefined,
      companyName: blocklist ? undefined : row[company]?.trim() || undefined,
      ...(reason >= 0 && row[reason]?.trim() ? { reason: row[reason].trim() } : {}),
      ...(custom.length
        ? { variables: Object.fromEntries(custom.map((f) => [f.name, row[f.index]?.trim() || ""])) }
        : {}),
    });
  }
  return { entries, invalid, duplicates };
}

// Server actions have a request-size limit. Measure serialized bytes before
// submitting anything so a single oversized row cannot cause a partial import.
export function blocklistBatches(entries: LeadEntry[]) {
  const max = 850_000;
  const encoder = new TextEncoder();
  const batches: LeadEntry[][] = [];
  let batch: LeadEntry[] = [];
  let bytes = 2;
  for (const entry of entries) {
    const size = encoder.encode(JSON.stringify(entry)).length + 1;
    if (size + 2 > max) throw new Error("A blocklist row is too large. Shorten its name or reason.");
    if (bytes + size > max || batch.length === 2000) {
      batches.push(batch);
      batch = [];
      bytes = 2;
    }
    batch.push(entry);
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

export function downloadCsv(filename: string, rows: Record<string, string | null>[]) {
  const csv = Papa.unparse(rows, { escapeFormulae: true });
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadLeadTemplate(blocklist = false) {
  const example = { email: "avery@example.com", firstName: "Avery", lastName: "Miller" };
  downloadCsv(blocklist ? "blocklist-template.csv" : "leads-template.csv", [
    blocklist
      ? { ...example, reason: "Requested removal" }
      : { ...example, company: "Example", "var:city": "Detroit" },
  ]);
}
