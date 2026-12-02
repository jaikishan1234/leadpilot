import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseCsv } from "../src/lib/import/csv.ts";
import { isUnsafeObjectKey } from "../src/lib/import/headers.ts";

describe("CSV parser", () => {
  it("parses a basic CSV with trimmed headers", () => {
    const result = parseCsv("Email,Full Name\na@b.com,Alice Smith\nb@b.com,Bob Jones\n");

    assert.deepEqual(result.headers, ["Email", "Full Name"]);
    assert.deepEqual(result.rows.map((r) => r.data), [
      { Email: "a@b.com", "Full Name": "Alice Smith" },
      { Email: "b@b.com", "Full Name": "Bob Jones" },
    ]);
    assert.deepEqual(result.rows.map((r) => r.rowNumber), [2, 3]);
    assert.deepEqual(result.errors, []);
  });

  it("strips a leading UTF-8 BOM", () => {
    const result = parseCsv("\uFEFFEmail,Name\na@b.com,Alice\n");

    assert.deepEqual(result.headers, ["Email", "Name"]);
    assert.deepEqual(result.rows.map((r) => r.data), [
      { Email: "a@b.com", Name: "Alice" },
    ]);
  });

  it("parses quoted fields containing commas", () => {
    const result = parseCsv('Email,Desc\na@b.com,"hello, world"\n');

    assert.deepEqual(result.rows.map((r) => r.data), [
      { Email: "a@b.com", Desc: "hello, world" },
    ]);
    assert.deepEqual(result.errors, []);
  });

  it("parses escaped double quotes inside quoted fields", () => {
    const result = parseCsv('Email,Desc\na@b.com,"say ""hi"", ok"\n');

    assert.deepEqual(result.rows.map((r) => r.data), [
      { Email: "a@b.com", Desc: 'say "hi", ok' },
    ]);
  });

  it("parses multiline quoted fields", () => {
    const result = parseCsv('Email,Desc\na@b.com,"line1\nline2"\n');

    assert.deepEqual(result.rows.map((r) => r.data), [
      { Email: "a@b.com", Desc: "line1\nline2" },
    ]);
  });

  it("preserves original spreadsheet row numbers (header = 1)", () => {
    const result = parseCsv("Email,Name\na@b.com,Alice\nb@b.com,Bob\n");

    assert.deepEqual(result.rows.map((r) => r.rowNumber), [2, 3]);
    assert.deepEqual(result.rows[0].data, { Email: "a@b.com", Name: "Alice" });
    assert.deepEqual(result.rows[1].data, { Email: "b@b.com", Name: "Bob" });
  });

  it("rejects empty input", () => {
    const result = parseCsv("");
    assert.equal(result.headers.length, 0);
    assert.equal(result.rows.length, 0);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "EMPTY_INPUT");
    assert.equal(result.errors[0].rowNumber, null);
  });

  it("rejects whitespace-only input", () => {
    const result = parseCsv("   \n \n");
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "EMPTY_INPUT");
  });

  it("rejects empty header names", () => {
    const result = parseCsv("Email,\na@b.com,x\n");
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "EMPTY_HEADER");
    assert.equal(result.headers.length, 0);
  });

  it("detects duplicate headers case-insensitively", () => {
    const result = parseCsv("Email,email\na@b.com,x\n");
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "DUPLICATE_HEADER");
    assert.equal(result.headers.length, 0);
  });

  it("detects duplicate headers with different spacing", () => {
    const result = parseCsv("First Name,first_name\na@b.com,x\n");
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "DUPLICATE_HEADER");
  });

  it("detects rows with too few columns", () => {
    const result = parseCsv("A,B,C\n1,2\n");
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].data.C, "");
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "TOO_FEW_COLUMNS");
    assert.equal(result.errors[0].rowNumber, 2);
  });

  it("detects rows with too many columns", () => {
    const result = parseCsv("A,B,C\n1,2,3,4\n");
    assert.equal(result.rows.length, 1);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "TOO_MANY_COLUMNS");
    assert.equal(result.errors[0].rowNumber, 2);
  });

  it("skips fully blank lines while preserving later row numbers", () => {
    const result = parseCsv("Email,Name\n\na@b.com,Alice\n\nb@b.com,Bob\n");

    assert.equal(result.rows.length, 2);
    assert.equal(result.rows[0].data.Email, "a@b.com");
    assert.equal(result.rows[1].data.Email, "b@b.com");
    // Row 2 is blank (skipped), row 3 is Alice, row 4 is blank (skipped), row 5 is Bob.
    assert.deepEqual(result.rows.map((r) => r.rowNumber), [3, 5]);
    assert.deepEqual(result.errors, []);
  });

  it("reports malformed quoted CSV as a file-level error", () => {
    const result = parseCsv('Email,Desc\na@b.com,"unterminated\n');

    assert.equal(result.rows.length, 0);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].code, "CSV_QUOTE_NOT_CLOSED");
    assert.equal(result.errors[0].rowNumber, null);
  });

  it("stores unsafe header keys as own properties without mutating the prototype", () => {
    const result = parseCsv("__proto__,constructor,prototype\na@b.com,x,y\n");

    assert.equal(result.rows[0].data["__proto__"], "a@b.com");
    assert.equal(result.rows[0].data.constructor, "x");
    assert.equal(result.rows[0].data.prototype, "y");
    // The object's real prototype must remain Object.prototype.
    assert.equal(Object.getPrototypeOf(result.rows[0].data), Object.prototype);
    // "hasOwnProperty" still works (not shadowed by the data).
    assert.equal(result.rows[0].data.hasOwnProperty("__proto__"), true);
  });

  it("flags unsafe header keys via isUnsafeObjectKey", () => {
    assert.equal(isUnsafeObjectKey("__proto__"), true);
    assert.equal(isUnsafeObjectKey("constructor"), true);
    assert.equal(isUnsafeObjectKey("prototype"), true);
    assert.equal(isUnsafeObjectKey("Email"), false);
    assert.equal(isUnsafeObjectKey("__proto__x"), false);
  });

  it("preserves raw row data keyed by original header names", () => {
    const result = parseCsv("Email,Full Name\na@b.com,Alice Smith\n");

    assert.deepEqual(result.rows[0].data, {
      Email: "a@b.com",
      "Full Name": "Alice Smith",
    });
    assert.equal(Object.keys(result.rows[0].data).length, 2);
  });

  it("trims header whitespace", () => {
    const result = parseCsv("  Email  ,  Full Name  \na@b.com,Alice\n");

    assert.deepEqual(result.headers, ["Email", "Full Name"]);
    assert.deepEqual(result.rows.map((r) => r.data), [
      { Email: "a@b.com", "Full Name": "Alice" },
    ]);
  });
});
