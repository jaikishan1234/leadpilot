import "server-only";

import { getEnv } from "../../lib/env.ts";
import { AppError } from "../errors.ts";

import {
  BATCH_JSON_SCHEMA,
  ClassificationValidationError,
  validateBatchResponse,
  type Classification,
} from "./schemas.ts";

const REQUEST_TIMEOUT_MS = 90_000;
const MAX_TRANSIENT_RETRIES = 3;

export class LlmRequestError extends Error {
  readonly status: number | null;
  readonly fatal: boolean;

  constructor(message: string, options: { status?: number | null; fatal?: boolean } = {}) {
    super(message);
    this.name = "LlmRequestError";
    this.status = options.status ?? null;
    this.fatal = options.fatal ?? false;
  }
}

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  raw?: unknown;
}

export interface StructuredGenerationResult {
  content: string;
  usage: LlmUsage;
}

interface ChatCompletionBody {
  choices?: Array<{
    finish_reason?: string;
    message?: { content?: unknown; refusal?: unknown };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    [key: string]: unknown;
  };
  error?: { message?: string; status?: string; code?: number };
}

export function getLlmModel(): string {
  return getEnv().LLM_MODEL;
}

export function assertLlmConfigured(): void {
  if (!getEnv().GEMINI_API_KEY) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Gemini is not configured. Add GEMINI_API_KEY to the environment.",
    );
  }
}

function endpoint(): string {
  const base = getEnv().LLM_BASE_URL.replace(/\/+$/, "");
  return `${base}/chat/completions`;
}

function extractContent(body: ChatCompletionBody): string {
  const message = body.choices?.[0]?.message;
  const content = message?.content;

  if (typeof content === "string") return content;

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .join("");
  }

  if (typeof message?.refusal === "string" && message.refusal.trim()) {
    throw new LlmRequestError(
      "The model refused to answer the classification request.",
      { fatal: true },
    );
  }

  return "";
}

function retryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1_000, 30_000);
    }
    const date = Date.parse(retryAfterHeader);
    if (Number.isFinite(date)) {
      return Math.min(Math.max(date - Date.now(), 0), 30_000);
    }
  }

  const base = 500 * 2 ** attempt;
  return base + Math.floor(Math.random() * 250);
}

function isRetryableStatus(status: number): boolean {
  return (
    status === 408 ||
    status === 409 ||
    status === 425 ||
    status === 429 ||
    status >= 500
  );
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const record = body as {
      error?: { message?: unknown };
      message?: unknown;
    };
    const message = record.error?.message ?? record.message;
    if (typeof message === "string" && message.trim()) {
      return message.trim().slice(0, 500);
    }
  }
  return `Gemini request failed with HTTP ${status}.`;
}

async function requestOnce(input: {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  extraInstruction?: string;
}): Promise<StructuredGenerationResult> {
  const messages = [
    { role: "system", content: input.system },
    { role: "user", content: input.user },
  ];

  if (input.extraInstruction) {
    messages.push({ role: "user", content: input.extraInstruction });
  }

  let response: Response;
  try {
    response = await fetch(endpoint(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: input.model,
        temperature: 0,
        messages,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: input.schemaName,
            strict: true,
            schema: input.jsonSchema,
          },
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw new LlmRequestError(
      error instanceof Error && error.name === "TimeoutError"
        ? "The Gemini request timed out."
        : "The Gemini request could not be reached.",
      { fatal: false },
    );
  }

  const text = await response.text();
  let body: ChatCompletionBody | null = null;
  try {
    body = text ? (JSON.parse(text) as ChatCompletionBody) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const status = response.status;
    const message = errorMessage(body, status);
    throw new LlmRequestError(message, {
      status,
      fatal: !isRetryableStatus(status),
    });
  }

  if (!body) {
    throw new LlmRequestError("Gemini returned a non-JSON response.", {
      status: response.status,
      fatal: false,
    });
  }

  const content = extractContent(body).trim();
  if (!content) {
    const finish = body.choices?.[0]?.finish_reason;
    throw new LlmRequestError(
      `Gemini returned an empty response${finish ? ` (finish reason: ${finish})` : ""}.`,
      { status: response.status, fatal: false },
    );
  }

  return {
    content,
    usage: {
      promptTokens: body.usage?.prompt_tokens,
      completionTokens: body.usage?.completion_tokens,
      totalTokens: body.usage?.total_tokens,
      raw: body.usage,
    },
  };
}

/**
 * Generate one structured response and validate it with the caller's schema.
 *
 * Transient failures (429/5xx/network) are retried with backoff. A malformed
 * or schema-invalid 200 response gets exactly one repair request. There is no
 * automatic model fallback: callers decide whether to retry individual items.
 */
export async function generateStructured<T>(input: {
  system: string;
  user: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  validate: (value: unknown) => T;
}): Promise<{ data: T; usage: LlmUsage }> {
  assertLlmConfigured();

  const env = getEnv();
  const apiKey = env.GEMINI_API_KEY!;
  const model = env.LLM_MODEL;

  let lastError: LlmRequestError | null = null;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
    let result: StructuredGenerationResult;

    try {
      result = await requestOnce({
        apiKey,
        model,
        system: input.system,
        user: input.user,
        schemaName: input.schemaName,
        jsonSchema: input.jsonSchema,
      });
    } catch (error) {
      if (!(error instanceof LlmRequestError)) throw error;
      if (error.fatal) throw error;
      lastError = error;
      if (attempt === MAX_TRANSIENT_RETRIES) break;
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelayMs(attempt, null)),
      );
      continue;
    }

    try {
      return {
        data: input.validate(JSON.parse(result.content)),
        usage: result.usage,
      };
    } catch (error) {
      // One repair request for malformed JSON/schema violations.
      const detail =
        error instanceof Error ? error.message.slice(0, 500) : "Invalid JSON.";

      const repaired = await requestOnce({
        apiKey,
        model,
        system: input.system,
        user: input.user,
        schemaName: input.schemaName,
        jsonSchema: input.jsonSchema,
        extraInstruction: `The previous response was invalid: ${detail}. Return only valid JSON matching the requested schema. Do not add markdown or commentary.`,
      });

      try {
        return {
          data: input.validate(JSON.parse(repaired.content)),
          usage: repaired.usage,
        };
      } catch (repairError) {
        if (repairError instanceof ClassificationValidationError) {
          throw repairError;
        }
        throw new ClassificationValidationError(
          "The model response was not valid JSON after a repair attempt.",
          [repairError instanceof Error ? repairError.message : "Unknown error"],
        );
      }
    }
  }

  throw new LlmRequestError(
    lastError?.message ?? "Gemini request failed after retries.",
    { status: lastError?.status ?? null, fatal: false },
  );
}

/**
 * Classify a batch and enforce exact key coverage. Thin wrapper so callers do
 * not have to repeat the schema/validation wiring.
 */
export async function classifyBatch(input: {
  system: string;
  payloadKey: "companies" | "titles";
  items: Array<Record<string, unknown> & { key: string }>;
}): Promise<{ results: Classification[]; usage: LlmUsage }> {
  const requestedKeys = input.items.map((item) => item.key);

  const { data, usage } = await generateStructured({
    system: input.system,
    user: JSON.stringify({ [input.payloadKey]: input.items }),
    schemaName: `${input.payloadKey}_classification`,
    jsonSchema: BATCH_JSON_SCHEMA,
    validate: (value) => validateBatchResponse(value, requestedKeys),
  });

  return { results: data, usage };
}

