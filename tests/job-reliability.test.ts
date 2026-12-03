import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ACTIVE_JOB_STATUSES,
  activeJobConflictMessage,
  isActiveJobConstraintError,
} from "../src/lib/jobs/conflict.ts";
import {
  IMPORT_FAILURE_FALLBACK,
  importFailureMessage,
  STORAGE_READ_FAILURE,
} from "../src/lib/import/failure.ts";
import { parseCsv } from "../src/lib/import/csv.ts";

// These modules are intentionally dependency-free so the Node test runner can
// import them without resolving the `@/` alias or the `server-only` marker.
// They are the single source of truth for user-facing conflict/failure copy,
// so asserting on them keeps the UI and API messages consistent.

describe("Active job conflict detection", () => {
  it("recognizes the partial unique index by constraint name", () => {
    const error = {
      code: "23505",
      constraint: "jobs_active_campaign_uq",
      message: 'duplicate key value violates unique constraint "jobs_active_campaign_uq"',
    };

    assert.equal(isActiveJobConstraintError(error), true);
  });

  it("recognizes the partial unique index from the message when constraint is absent", () => {
    const error = new Error(
      'duplicate key value violates unique constraint "jobs_active_campaign_uq"',
    ) as Error & { code: string };
    error.code = "23505";

    assert.equal(isActiveJobConstraintError(error), true);
  });

  it("ignores unique violations for unrelated constraints", () => {
    const error = {
      code: "23505",
      constraint: "leads_campaign_email_uq",
      message: 'duplicate key value violates unique constraint "leads_campaign_email_uq"',
    };

    assert.equal(isActiveJobConstraintError(error), false);
  });

  it("ignores non-unique SQLSTATE errors", () => {
    const error = {
      code: "23503",
      constraint: "jobs_active_campaign_uq",
      message: "foreign key violation",
    };

    assert.equal(isActiveJobConstraintError(error), false);
  });

  it("ignores null, undefined, strings, and plain errors", () => {
    assert.equal(isActiveJobConstraintError(null), false);
    assert.equal(isActiveJobConstraintError(undefined), false);
    assert.equal(isActiveJobConstraintError("23505"), false);
    assert.equal(isActiveJobConstraintError(new Error("boom")), false);
  });

  it("detects the constraint through a wrapped cause chain", () => {
    const driverError = {
      code: "23505",
      constraint: "jobs_active_campaign_uq",
      message: 'duplicate key value violates unique constraint "jobs_active_campaign_uq"',
    };
    const wrapped = new Error("Failed query: insert into jobs", {
      cause: driverError,
    });

    assert.equal(isActiveJobConstraintError(wrapped), true);
  });
});

describe("Active job conflict messages", () => {
  it("tells the user a live job is already in progress", () => {
    for (const status of ["queued", "running", undefined, null]) {
      const message = activeJobConflictMessage(status);
      assert.match(message, /already in progress/i);
    }
  });

  it("tells the user to resume a paused job instead of overwriting it", () => {
    const message = activeJobConflictMessage("paused");
    assert.match(message, /paused/i);
    assert.match(message, /resume/i);
  });

  it("never leaks database internals", () => {
    for (const status of ["queued", "running", "paused"]) {
      const message = activeJobConflictMessage(status);
      assert.doesNotMatch(message, /23505|constraint|index|sql|jobs_active_campaign_uq/i);
    }
  });

  it("lists exactly the statuses the active-job index covers", () => {
    assert.deepEqual([...ACTIVE_JOB_STATUSES], ["queued", "running", "paused"]);
    const statuses: readonly string[] = ACTIVE_JOB_STATUSES;
    assert.equal(statuses.includes("completed"), false);
    assert.equal(statuses.includes("failed"), false);
  });
});

describe("Import failure copy", () => {
  it("passes through an expected application error message", () => {
    const message = "The CSV file could not be read. Upload it again on the Files page.";
    assert.equal(importFailureMessage(message), message);
  });

  it("trims surrounding whitespace from application messages", () => {
    assert.equal(
      importFailureMessage("  No CSV file is attached to this campaign.  "),
      "No CSV file is attached to this campaign.",
    );
  });

  it("falls back for missing or blank messages", () => {
    assert.equal(importFailureMessage(null), IMPORT_FAILURE_FALLBACK);
    assert.equal(importFailureMessage(undefined), IMPORT_FAILURE_FALLBACK);
    assert.equal(importFailureMessage(""), IMPORT_FAILURE_FALLBACK);
    assert.equal(importFailureMessage("   "), IMPORT_FAILURE_FALLBACK);
  });

  it("keeps the fallback user-facing and free of database internals", () => {
    assert.match(IMPORT_FAILURE_FALLBACK, /import failed/i);
    assert.doesNotMatch(
      IMPORT_FAILURE_FALLBACK,
      /23505|constraint|index|sql|stack|jobs_active_campaign_uq/i,
    );
  });

  it("keeps the storage read failure user-safe", () => {
    assert.match(STORAGE_READ_FAILURE, /could not be read/i);
    assert.doesNotMatch(
      STORAGE_READ_FAILURE,
      /blob|bucket|signed|token|stack|enoent/i,
    );
    // The service passes this AppError message through the failure mapper.
    assert.equal(importFailureMessage(STORAGE_READ_FAILURE), STORAGE_READ_FAILURE);
  });
});

describe("File-level CSV parse failures", () => {
  // The import service treats any error with `rowNumber === null` as fatal for
  // the whole import. These cases must keep producing file-level errors so a
  // broken CSV fails consistently instead of importing partial data.
  function fileLevelErrors(csv: string) {
    return parseCsv(csv).errors.filter((error) => error.rowNumber === null);
  }

  it("fails on empty input", () => {
    const errors = fileLevelErrors("   \n  \n");
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, "EMPTY_INPUT");
  });

  it("fails on an unclosed quote", () => {
    const errors = fileLevelErrors('Email,Name\n"unterminated,Alice\n');
    assert.ok(errors.length > 0, "Expected a file-level parse error");
    assert.equal(errors[0].rowNumber, null);
  });

  it("fails on duplicate headers", () => {
    const errors = fileLevelErrors("Email,email\na@b.com,a@b.com\n");
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, "DUPLICATE_HEADER");
  });

  it("fails on an empty header name", () => {
    const errors = fileLevelErrors("Email,,Name\na@b.com,x,Alice\n");
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, "EMPTY_HEADER");
  });

  it("does not treat a row-level column mismatch as fatal", () => {
    const result = parseCsv("Email,Name\na@b.com,Alice,extra\n");
    const fatal = result.errors.filter((error) => error.rowNumber === null);
    assert.equal(fatal.length, 0, "Row-level issues must not abort the import");
    assert.ok(result.errors.some((error) => error.rowNumber !== null));
  });
});
