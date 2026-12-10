import type { Response } from "express";

type Cell = string | number | boolean | Date | null | undefined;

export function csvText(headers: string[], records: Cell[][]) {
  const cell = (value: Cell) => {
    let text = value instanceof Date ? value.toISOString() : String(value ?? "");
    if (typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@-])/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return "\uFEFF" + [headers, ...records].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function downloadCsv(response: Response, filename: string, headers: string[], records: Cell[][]) {
  response.attachment(filename).set("Content-Type", "text/csv; charset=utf-8").send(csvText(headers, records));
}
