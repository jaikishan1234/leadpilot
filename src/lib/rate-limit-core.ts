/**
 * Pure fixed-window rate limiting.
 *
 * This module deliberately has no Next.js, `server-only`, or database imports
 * so the bucket logic can be unit tested with a deterministic clock. The
 * request-scoped wrapper lives in `src/server/security/rate-limit.ts`.
 */

export interface HeaderReader {
  get(name: string): string | null;
}

export interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitExceededDetails {
  retryAfterSeconds: number;
}

export type RateLimitErrorFactory = (
  details: RateLimitExceededDetails,
) => Error;

export interface RateLimiterOptions {
  /** Injectable clock for deterministic tests. Defaults to `Date.now`. */
  now?: () => number;
  /** Builds the error thrown when a bucket is exhausted. */
  createError?: RateLimitErrorFactory;
}

export interface RateLimiter {
  rateLimit(key: string, limit: number, windowMs: number): void;
}

const MAX_BUCKETS = 5_000;
const PRUNE_THRESHOLD = 1_000;

function defaultErrorFactory(details: RateLimitExceededDetails): Error {
  const error = new Error("Too many requests. Try again shortly.");
  error.name = "RateLimitExceededError";
  (error as Error & { details?: RateLimitExceededDetails }).details = details;
  return error;
}

export function createRateLimiter(
  options: RateLimiterOptions = {},
): RateLimiter {
  const buckets = new Map<string, RateLimitBucket>();
  const now = options.now ?? Date.now;
  const createError = options.createError ?? defaultErrorFactory;

  function prune(at: number): void {
    if (buckets.size < PRUNE_THRESHOLD) return;

    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= at) buckets.delete(key);
    }

    // A runaway key space should not grow without bound. Clearing is safe: the
    // limiter is best-effort and per-instance anyway.
    if (buckets.size > MAX_BUCKETS) buckets.clear();
  }

  function rateLimit(key: string, limit: number, windowMs: number): void {
    const at = now();
    prune(at);

    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= at) {
      buckets.set(key, { count: 1, resetAt: at + windowMs });
      return;
    }

    if (bucket.count >= limit) {
      throw createError({
        retryAfterSeconds: Math.ceil((bucket.resetAt - at) / 1_000),
      });
    }

    bucket.count += 1;
  }

  return { rateLimit };
}

export function clientIp(source: HeaderReader): string {
  const forwarded = source.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first || source.get("x-real-ip") || "unknown";
}
