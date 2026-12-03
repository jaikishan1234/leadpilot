import { z } from "zod";

export { AI_SCHEMA_VERSION } from "../../lib/ai/schema-version.ts";

/**
 * The single classification shape used by both company fit and title fit.
 * Strict objects reject extra fields instead of silently dropping them.
 */
export const classificationSchema = z.strictObject({
  key: z.string().min(1),
  fit: z.enum(["fit", "no_fit"]),
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1).max(1000),
});

export type Classification = z.infer<typeof classificationSchema>;

export const batchResponseSchema = z.strictObject({
  results: z.array(classificationSchema),
});

export type BatchResponse = z.infer<typeof batchResponseSchema>;

/**
 * JSON Schema sent to the provider. Kept alongside the Zod schema so the
 * provider contract is explicit and stable across endpoints.
 */
export const BATCH_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["results"],
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "fit", "confidence", "reason"],
        properties: {
          key: { type: "string" },
          fit: { type: "string", enum: ["fit", "no_fit"] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          reason: { type: "string" },
        },
      },
    },
  },
};

export class ClassificationValidationError extends Error {
  readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(message);
    this.name = "ClassificationValidationError";
    this.issues = issues;
  }
}

/**
 * Validate a provider response against the requested keys.
 *
 * Every requested key must appear exactly once, and the provider may not
 * invent extra keys. A missing result is never defaulted to "fit".
 */
export function validateBatchResponse(
  data: unknown,
  requestedKeys: string[],
): Classification[] {
  const parsed = batchResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new ClassificationValidationError(
      "The model response did not match the required JSON schema.",
      parsed.error.issues.map(
        (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
      ),
    );
  }

  const expected = new Set(requestedKeys);
  const seen = new Set<string>();

  for (const result of parsed.data.results) {
    if (!expected.has(result.key)) {
      throw new ClassificationValidationError(
        "The model returned a key that was not requested.",
        [`Unexpected key: ${result.key}`],
      );
    }
    if (seen.has(result.key)) {
      throw new ClassificationValidationError(
        "The model returned the same key more than once.",
        [`Duplicate key: ${result.key}`],
      );
    }
    seen.add(result.key);
  }

  const missing = requestedKeys.filter((key) => !seen.has(key));
  if (missing.length > 0) {
    throw new ClassificationValidationError(
      "The model response omitted one or more requested keys.",
      missing.map((key) => `Missing key: ${key}`),
    );
  }

  return parsed.data.results;
}
