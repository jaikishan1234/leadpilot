import "server-only";

import { headers } from "next/headers";

import { AppError } from "../errors";

interface HeaderReader {
  get(name: string): string | null;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5_000;

function clientIp(source: HeaderReader): string {
  const forwarded = source.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first || source.get("x-real-ip") || "unknown";
}

function prune(now: number): void {
  if (buckets.size < 1_000) return;

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }

  // A runaway key space should not grow without bound. Clearing is safe: the
  // limiter is best-effort and per-instance anyway.
  if (buckets.size > MAX_BUCKETS) buckets.clear();
}

/**
 * Best-effort, in-memory rate limiting.
 *
 * Serverless instances do not share this map, so it reduces casual abuse but
 * is not a reliable global quota. Vercel's edge/WAF controls remain the real
 * perimeter.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): void {
  const now = Date.now();
  prune(now);

  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }

  if (bucket.count >= limit) {
    throw new AppError("RATE_LIMITED", "Too many requests. Try again shortly.", {
      retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1_000),
    });
  }

  bucket.count += 1;
}

export function rateLimitRequest(
  request: Request,
  scope: string,
  limit: number,
  windowMs: number,
): void {
  rateLimit(`${scope}:${clientIp(request.headers)}`, limit, windowMs);
}

export async function rateLimitServerAction(
  scope: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  const requestHeaders = await headers();
  rateLimit(`${scope}:${clientIp(requestHeaders)}`, limit, windowMs);
}
