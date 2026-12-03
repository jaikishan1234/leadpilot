import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { issueReasonSchema, leadStatusSchema } from "../src/lib/validation/enum-filters.ts";
import {
  issueReasonEnum,
  leadStatusEnum,
} from "../src/server/db/schema.ts";

describe("Lead status enum validation", () => {
  it("accepts every value from the database enum", () => {
    for (const value of leadStatusEnum.enumValues) {
      const parsed = leadStatusSchema.safeParse(value);
      assert.ok(parsed.success, `expected ${value} to be valid`);
      assert.equal(parsed.data, value);
    }
  });

  it("rejects arbitrary strings", () => {
    for (const invalid of ["", "unknown", "APPROVED", "company fit", "123"]) {
      const parsed = leadStatusSchema.safeParse(invalid);
      assert.ok(!parsed.success, `expected ${invalid} to be invalid`);
    }
  });

  it("rejects missing values", () => {
    const parsed = leadStatusSchema.safeParse(undefined);
    assert.ok(!parsed.success);
  });
});

describe("Issue reason enum validation", () => {
  it("accepts every value from the database enum", () => {
    for (const value of issueReasonEnum.enumValues) {
      const parsed = issueReasonSchema.safeParse(value);
      assert.ok(parsed.success, `expected ${value} to be valid`);
      assert.equal(parsed.data, value);
    }
  });

  it("rejects arbitrary strings", () => {
    for (const invalid of ["", "unknown", "PARSE_ERROR", "blank email", "123"]) {
      const parsed = issueReasonSchema.safeParse(invalid);
      assert.ok(!parsed.success, `expected ${invalid} to be invalid`);
    }
  });

  it("rejects missing values", () => {
    const parsed = issueReasonSchema.safeParse(undefined);
    assert.ok(!parsed.success);
  });
});
