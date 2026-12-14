import Papa from "papaparse";

// Spreadsheet escaping would turn a leading +, - or = into a different mailbox.
// Recognize the mailto prefix when reimporting these unusual addresses.
export function csvAddress(email: string) {
  return /^[+=-]/.test(email) ? "mailto:" + email : email;
}

export function csvDownload<T extends { id: string }>(
  name: string,
  header: string[],
  page: (cursor: string | undefined, size: number) => Promise<T[]>,
  row: (item: T) => (string | null | undefined)[],
) {
  const encoder = new TextEncoder();
  const size = 500;
  let cursor: string | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("\uFEFF" + header.join(",") + "\r\n"));
    },
    async pull(controller) {
      const items = await page(cursor, size);
      if (items.length) {
        controller.enqueue(encoder.encode(Papa.unparse(items.map(row), { escapeFormulae: true }) + "\r\n"));
        cursor = items[items.length - 1].id;
      }
      if (items.length < size) controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="open-cold-email-' + name + '.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
