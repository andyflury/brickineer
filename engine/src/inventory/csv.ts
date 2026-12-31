// CSV reading and writing: quoted fields, doubled quotes, minimal quoting.

const DOUBLED = "values are separated by commas, and one that holds a comma or a quote mark stands in quote marks, each quote mark inside it doubled";

// The rows of a CSV text, without the byte order mark that some programs write before it. A quote mark opens a quoted field only where nothing but blanks stands before it in the field, and is text elsewhere. Text after the closing one, and a field that is never closed, are refused with the name of `file`.
export function parseCsv(marked: string, file = "the CSV text"): string[][] {
  const text = marked.replace(/^\u{feff}/u, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false; // the field was quoted and has ended
  let opened = 0; // the row in which the last quoted field began
  let started = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else field += ch;
      continue;
    }
    if (ch === '"' && !closed && field.trim() === "") {
      quoted = true;
      opened = rows.length + 1;
      started = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      closed = false;
      started = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      if (started || field !== "") rows.push([...row, field]);
      row = [];
      field = "";
      closed = false;
      started = false;
    } else {
      if (closed && ch.trim() !== "") throw new Error(`${file} row ${opened}: text follows the closing quote mark of a value; ${DOUBLED}`);
      field += ch;
      started = true;
    }
  }
  if (quoted) throw new Error(`${file} row ${opened}: a quote mark opens a value and none closes it; ${DOUBLED}`);
  if (started || field !== "") rows.push([...row, field]);
  return rows;
}

// Header-keyed records; a short row leaves its missing keys empty. The header may name the columns that `needs` lists in any order, and others beside them; one that lacks a needed column is refused with the file's name.
export function parseRecords(text: string, needs?: { file: string; columns: readonly string[] }): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text, needs?.file);
  if (!header) return [];
  const lacking = needs?.columns.filter((c) => !header.includes(c)) ?? [];
  if (needs && lacking.length > 0) throw new Error(`${needs.file}: the first line is "${header.join(",").slice(0, 200)}" and lacks ${lacking.join(", ")}; it must name these columns, separated by commas`);
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

const quote = (field: string): string => (/[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field);

// One line per row, LF-terminated.
export const writeCsv = (rows: (string | number)[][]): string => rows.map((r) => `${r.map((f) => quote(String(f))).join(",")}\n`).join("");
