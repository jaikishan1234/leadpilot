/**
 * Robust CSV parsing for lead imports.
 *
 * Built on `csv-parse/sync` (no custom CSV parser). Returns a structured
 * result with headers, safe row objects, and row-level errors. Never throws
 * for malformed CSV; parse problems are reported in `errors` so callers can
 * decide whether to abort or continue.
 *
 * This module is pure and independent of database access.
 */

import { parse as csvParseSync } from "csv-parse/sync";

import {
  canonicalHeaderKey,
  isUnsafeObjectKey,
} from "./headers.ts";

const UTF8_BOM = "\uFEFF";

/**
 * A single parsed data row. Header names are used as keys; unsafe keys
 * (`__proto__`, `constructor`, `prototype`) are stored as own data properties
 * via `Object.defineProperty` so they cannot mutate the object prototype.
 */
export type CsvRow = Record<string, string>;

/**
 * A parsed data row together with its 1-based spreadsheet row number
 * (header = 1, first data row = 2).
 */
export interface CsvRowEntry {
  /** 1-based spreadsheet row number, including the header row. */
  rowNumber: number;
  /** The row data, keyed by original (trimmed) header name. */
  data: CsvRow;
}

/**
 * A row-level parsing problem.
 */
export interface CsvError {
  /** 1-based spreadsheet row number (header = 1), or null for file-level errors. */
  rowNumber: number | null;
  /** 1-based column index within the row, when known. */
  column: number | null;
  /** Machine-readable error code. */
  code: string;
  /** Human-readable message. */
  message: string;
}

/**
 * Structured result of parsing a CSV document.
 */
export interface CsvParseResult {
  /** Original (trimmed) header names in file order. */
  headers: string[];
  /** Parsed data rows, each with its spreadsheet row number. */
  rows: CsvRowEntry[];
  /** Row-level errors (column-count mismatches, fatal parse errors, etc.). */
  errors: CsvError[];
}

function fileLevelError(code: string, message: string): CsvError {
  return { rowNumber: null, column: null, code, message };
}

function rowError(
  rowNumber: number | null,
  column: number | null,
  code: string,
  message: string,
): CsvError {
  return { rowNumber, column, code, message };
}

/**
 * Strip a leading UTF-8 BOM from a string if present.
 */
function stripBom(text: string): string {
  return text.startsWith(UTF8_BOM) ? text.slice(1) : text;
}

/**
 * Build a safe row object from header names and field values.
 *
 * Missing values are padded with `""`. Extra values beyond the header count
 * are ignored (reported separately as a column-count error).
 *
 * Unsafe header keys are assigned with `Object.defineProperty` so they become
 * own data properties and cannot reset the object prototype.
 */
function buildRow(headers: string[], values: string[]): CsvRow {
  const row: CsvRow = {};
  const count = Math.min(headers.length, values.length);

  for (let i = 0; i < count; i += 1) {
    const key = headers[i];
    const value = values[i] ?? "";
    if (isUnsafeObjectKey(key)) {
      Object.defineProperty(row, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      row[key] = value;
    }
  }

  // Pad missing columns with empty strings so every header is represented.
  for (let i = count; i < headers.length; i += 1) {
    const key = headers[i];
    if (isUnsafeObjectKey(key)) {
      Object.defineProperty(row, key, {
        value: "",
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      row[key] = "";
    }
  }

  return row;
}

/**
 * Parse a CSV string/buffer into headers, rows, and row-level errors.
 *
 * Options used with `csv-parse/sync`:
 * - `columns: false` — we manage header mapping ourselves for full control.
 * - `relax_column_count: true` — rows with wrong column counts are still
 *   returned, with the inconsistency surfaced in `info.error`.
 * - `skip_empty_lines: false` — blank lines are preserved as records so row
 *   numbers stay stable; we filter them manually.
 * - `info: true` — gives us the 1-based record number (header = 1).
 */
export function parseCsv(
  input: string | Buffer | Uint8Array,
): CsvParseResult {
  // Normalize input to a string and strip a leading UTF-8 BOM.
  let text: string;
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    text = new TextDecoder("utf-8").decode(input);
  } else {
    text = input;
  }

  text = stripBom(text);

  if (text.trim().length === 0) {
    return {
      headers: [],
      rows: [],
      errors: [
        fileLevelError(
          "EMPTY_INPUT",
          "The CSV input is empty or contains only whitespace.",
        ),
      ],
    };
  }

  let records: Array<{ record: string[]; info: { records: number; error?: unknown } }>;
  try {
    // @ts-expect-error — `info: true` returns `{ record, info }[]` but the
    // type declaration narrows to `string[][]` when `columns: false`.
    records = csvParseSync(text, {
      columns: false,
      relax_column_count: true,
      skip_empty_lines: false,
      info: true,
      trim: false,
      bom: false, // we handle BOM ourselves above
    }) as Array<{ record: string[]; info: { records: number; error?: unknown } }>;
  } catch (error) {
    const csvError = error as { code?: string; message?: string };
    return {
      headers: [],
      rows: [],
      errors: [
        fileLevelError(
          csvError.code ?? "PARSE_ERROR",
          csvError.message ??
            "Failed to parse the CSV. Check that quotes and field delimiters are balanced.",
        ),
      ],
    };
  }

  if (records.length === 0) {
    return {
      headers: [],
      rows: [],
      errors: [
        fileLevelError(
          "EMPTY_INPUT",
          "The CSV input contains no records.",
        ),
      ],
    };
  }

  // The first record is the header row (record number 1).
  const headerRecord = records[0];
  const rawHeaders = headerRecord.record.map((h) => h.trim());

  // Reject missing/empty headers.
  for (let i = 0; i < rawHeaders.length; i += 1) {
    if (rawHeaders[i] === "") {
      return {
        headers: [],
        rows: [],
        errors: [
          fileLevelError(
            "EMPTY_HEADER",
            `Column ${i + 1} has an empty header name.`,
          ),
        ],
      };
    }
  }

  // Detect duplicate headers case-insensitively (using canonical keys).
  const seen = new Map<string, number>(); // canonical key -> 1-based column index
  for (let i = 0; i < rawHeaders.length; i += 1) {
    const key = canonicalHeaderKey(rawHeaders[i]);
    if (seen.has(key)) {
      return {
        headers: [],
        rows: [],
        errors: [
          fileLevelError(
            "DUPLICATE_HEADER",
            `Duplicate header "${rawHeaders[i]}" (columns ${seen.get(key)} and ${i + 1}).`,
          ),
        ],
      };
    }
    seen.set(key, i + 1);
  }

  const headers = rawHeaders;
  const rows: CsvRowEntry[] = [];
  const errors: CsvError[] = [];

  // Process data rows (record number 2 onwards).
  for (let index = 1; index < records.length; index += 1) {
    const entry = records[index];
    const recordNumber = entry.info.records ?? index + 1; // 1-based, header = 1
    const values = entry.record;

    // Skip fully blank lines (every value trims empty) but preserve row numbers.
    if (values.every((value) => value.trim() === "")) {
      continue;
    }

    let column: number | null = null;
    let code: string | null = null;
    let message: string | null = null;

    const recordError = entry.info.error as
      | { code?: string; column?: number; message?: string }
      | undefined;

    // csv-parse surfaces inconsistent field lengths via info.error; use its
    // column/message as supplementary detail, but normalize the code so it
    // always reflects whether the row had too few or too many columns.
    if (recordError) {
      column = recordError.column ?? null;
      message = recordError.message ?? null;
    }
    if (values.length < headers.length) {
      code = "TOO_FEW_COLUMNS";
      message =
        message ??
        `Row ${recordNumber} has ${values.length} column(s) but the header expects ${headers.length}.`;
    } else if (values.length > headers.length) {
      code = "TOO_MANY_COLUMNS";
      message =
        message ??
        `Row ${recordNumber} has ${values.length} column(s) but the header expects ${headers.length}.`;
    }

    if (code) {
      errors.push(rowError(recordNumber, column, code, message ?? ""));
    }

    rows.push({ rowNumber: recordNumber, data: buildRow(headers, values) });
  }

  return { headers, rows, errors };
}
