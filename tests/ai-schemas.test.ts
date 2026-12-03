import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ClassificationValidationError,
  validateBatchResponse,
} from "../src/server/ai/schemas.ts";

describe("AI batch response validation", () => {
  it("accepts an exact, complete batch", () => {
    const results = validateBatchResponse(
      {
        results: [
          {
            key: "acme",
            fit: "fit",
            confidence: 0.9,
            reason: "Matches the ICP.",
          },
          {
            key: "other",
            fit: "no_fit",
            confidence: 0.8,
            reason: "Outside the target segment.",
          },
        ],
      },
      ["acme", "other"],
    );

    assert.equal(results.length, 2);
    assert.equal(results[0].key, "acme");
  });

  it("rejects a missing key instead of defaulting it to fit", () => {
    assert.throws(
      () =>
        validateBatchResponse(
          {
            results: [
              {
                key: "acme",
                fit: "fit",
                confidence: 1,
                reason: "Matches.",
              },
            ],
          },
          ["acme", "missing"],
        ),
      (error: unknown) =>
        error instanceof ClassificationValidationError &&
        error.message.includes("omitted"),
    );
  });

  it("rejects an unknown key", () => {
    assert.throws(
      () =>
        validateBatchResponse(
          {
            results: [
              {
                key: "acme",
                fit: "fit",
                confidence: 1,
                reason: "Matches.",
              },
              {
                key: "ghost",
                fit: "fit",
                confidence: 1,
                reason: "Not requested.",
              },
            ],
          },
          ["acme"],
        ),
      /not requested/,
    );
  });

  it("rejects a duplicate key", () => {
    assert.throws(
      () =>
        validateBatchResponse(
          {
            results: [
              {
                key: "acme",
                fit: "fit",
                confidence: 1,
                reason: "Matches.",
              },
              {
                key: "acme",
                fit: "no_fit",
                confidence: 1,
                reason: "Duplicate.",
              },
            ],
          },
          ["acme"],
        ),
      /more than once/,
    );
  });

  it("rejects an invalid fit value", () => {
    assert.throws(
      () =>
        validateBatchResponse(
          {
            results: [
              {
                key: "acme",
                fit: "maybe",
                confidence: 1,
                reason: "Invalid.",
              },
            ],
          },
          ["acme"],
        ),
      /required JSON schema/,
    );
  });

  it("rejects an extra field", () => {
    assert.throws(
      () =>
        validateBatchResponse(
          {
            results: [
              {
                key: "acme",
                fit: "fit",
                confidence: 1,
                reason: "Matches.",
                extra: true,
              },
            ],
          },
          ["acme"],
        ),
      /required JSON schema/,
    );
  });
});
