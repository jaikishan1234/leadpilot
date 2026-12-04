import { z } from "zod";

import {
  MIN_ADMIN_PASSWORD_LENGTH,
  MIN_SESSION_SECRET_LENGTH,
  resolveAuthConfig,
  type AuthConfig,
} from "./auth/config.ts";

/**
 * Minimum length for the worker bearer secret. Shorter values fail closed
 * instead of silently authenticating the scheduled worker.
 */
export const MIN_WORKER_SECRET_LENGTH = 32;

/**
 * Environment schema.
 *
 * Every variable is optional at parse time so that `next build` and static
 * analysis never fail on a machine without credentials. Code that needs a
 * value calls the matching `require*` helper, which fails with an actionable
 * message at request time instead.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  APP_BASE_URL: z.url().default("http://localhost:3000"),

  // Database (Neon). DATABASE_URL is pooled; the unpooled URL is used by
  // drizzle-kit for migrations.
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),

  // Vercel Blob (CSV + ICP PDF storage).
  BLOB_READ_WRITE_TOKEN: z.string().min(1).optional(),

  // LLM: Google Gemini via its OpenAI-compatible endpoint.
  GEMINI_API_KEY: z.string().min(1).optional(),
  LLM_BASE_URL: z
    .url()
    .default("https://generativelanguage.googleapis.com/v1beta/openai/"),
  LLM_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),

  // QStash (durable worker ticks).
  QSTASH_TOKEN: z.string().min(1).optional(),
  QSTASH_CURRENT_SIGNING_KEY: z.string().min(1).optional(),
  QSTASH_NEXT_SIGNING_KEY: z.string().min(1).optional(),

  // Internal route protection.
  WORKER_SECRET: z.string().min(1).optional(),
  CRON_SECRET: z.string().min(1).optional(),

  // Single-owner administrator authentication. Values are validated in
  // `resolveAuthConfig` so a weak/missing configuration fails closed at
  // request time instead of breaking unrelated routes during env parsing.
  ADMIN_PASSWORD: z.string().min(1).optional(),
  SESSION_SECRET: z.string().min(1).optional(),
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .max(24 * 30)
    .default(12),

  // Upload limits. The sample CSV structure is ~2 KB per row, so a 30,000-row
  // file can exceed 50 MB. 100 MB is the Phase 2 default.
  MAX_CSV_MB: z.coerce.number().int().positive().default(100),
  MAX_PDF_MB: z.coerce.number().int().positive().default(10),

  // AI batching.
  AI_COMPANY_BATCH_SIZE: z.coerce.number().int().positive().max(50).default(8),
  AI_TITLE_BATCH_SIZE: z.coerce.number().int().positive().max(100).default(25),
  AI_CONCURRENCY: z.coerce.number().int().positive().max(10).default(3),

  // Worker tick budget (must stay below the route's maxDuration).
  WORKER_TIME_BUDGET_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(300_000)
    .default(45_000),
});

export type Env = z.infer<typeof envSchema>;

export class EnvironmentValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(
      `Invalid environment configuration:\n${issues
        .map((issue) => `  - ${issue}`)
        .join("\n")}`,
    );
    this.name = "EnvironmentValidationError";
    this.issues = issues;
  }
}

export class MissingEnvironmentError extends Error {
  readonly variable: string;

  constructor(variable: string, hint?: string) {
    super(
      `Missing required environment variable ${variable}.${
        hint ? ` ${hint}` : ""
      } See .env.example for the full list.`,
    );
    this.name = "MissingEnvironmentError";
    this.variable = variable;
  }
}

/** Drop empty strings so optional variables behave as truly unset. */
function cleanSource(source: NodeJS.ProcessEnv): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string" && value.trim() !== "") {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/** Parse and validate an environment object. Exported for tests. */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(cleanSource(source));

  if (!result.success) {
    throw new EnvironmentValidationError(
      result.error.issues.map(
        (issue) =>
          `${issue.path.join(".") || "(root)"}: ${issue.message}`,
      ),
    );
  }

  return result.data;
}

let cachedEnv: Env | undefined;

/** Lazily validated environment. Safe to call from server components. */
export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = parseEnv();
  }
  return cachedEnv;
}

/** Reset the cache. Only useful in tests. */
export function resetEnvCache(): void {
  cachedEnv = undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(getEnv().DATABASE_URL);
}

export function isBlobConfigured(): boolean {
  return Boolean(getEnv().BLOB_READ_WRITE_TOKEN);
}

export function isLlmConfigured(): boolean {
  return Boolean(getEnv().GEMINI_API_KEY);
}

export function isQstashConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.QSTASH_TOKEN && env.QSTASH_CURRENT_SIGNING_KEY);
}

export function requireDatabaseUrl(): string {
  const { DATABASE_URL } = getEnv();
  if (!DATABASE_URL) {
    throw new MissingEnvironmentError(
      "DATABASE_URL",
      "Create a Neon project and copy the pooled connection string.",
    );
  }
  return DATABASE_URL;
}

export function requireDatabaseUrlUnpooled(): string {
  const env = getEnv();
  const url = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
  if (!url) {
    throw new MissingEnvironmentError(
      "DATABASE_URL_UNPOOLED",
      "Use the direct (non-pooled) Neon connection string for migrations.",
    );
  }
  return url;
}

export function requireBlobToken(): string {
  const { BLOB_READ_WRITE_TOKEN } = getEnv();
  if (!BLOB_READ_WRITE_TOKEN) {
    throw new MissingEnvironmentError(
      "BLOB_READ_WRITE_TOKEN",
      "Create a Vercel Blob store and copy its read/write token.",
    );
  }
  return BLOB_READ_WRITE_TOKEN;
}

export function requireGeminiKey(): string {
  const { GEMINI_API_KEY } = getEnv();
  if (!GEMINI_API_KEY) {
    throw new MissingEnvironmentError(
      "GEMINI_API_KEY",
      "Create a key in Google AI Studio.",
    );
  }
  return GEMINI_API_KEY;
}

export function requireWorkerSecret(): string {
  const { WORKER_SECRET } = getEnv();
  if (
    !WORKER_SECRET ||
    WORKER_SECRET.length < MIN_WORKER_SECRET_LENGTH
  ) {
    throw new MissingEnvironmentError(
      "WORKER_SECRET",
      `Generate a secret of at least ${MIN_WORKER_SECRET_LENGTH} characters with: openssl rand -hex 32`,
    );
  }
  return WORKER_SECRET;
}

/** True only when the worker secret is present and long enough to use. */
export function isWorkerConfigured(): boolean {
  const { WORKER_SECRET } = getEnv();
  return (
    typeof WORKER_SECRET === "string" &&
    WORKER_SECRET.length >= MIN_WORKER_SECRET_LENGTH
  );
}

/**
 * Resolve the single-owner auth configuration. Returns `null` when
 * `ADMIN_PASSWORD` or `SESSION_SECRET` is missing or too weak; callers must
 * fail closed in that case.
 */
export function getAuthConfig(): AuthConfig | null {
  return resolveAuthConfig(getEnv());
}

export function isAuthConfigured(): boolean {
  return getAuthConfig() !== null;
}

export function requireAuthConfig(): AuthConfig {
  const config = getAuthConfig();
  if (!config) {
    throw new MissingEnvironmentError(
      "ADMIN_PASSWORD / SESSION_SECRET",
      `Set ADMIN_PASSWORD (at least ${MIN_ADMIN_PASSWORD_LENGTH} characters) and SESSION_SECRET (at least ${MIN_SESSION_SECRET_LENGTH} characters). Generate the secret with: openssl rand -hex 32`,
    );
  }
  return config;
}
