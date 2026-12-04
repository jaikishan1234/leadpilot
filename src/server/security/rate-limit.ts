import "server-only";

import { headers } from "next/headers";

import { clientIp, createRateLimiter } from "@/lib/rate-limit-core";

import { AppError } from "../errors";

const limiter = createRateLimiter({
  createError: (details) =>
    new AppError(
      "RATE_LIMITED",
      "Too many requests. Try again shortly.",
      details,
    ),
});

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
  limiter.rateLimit(key, limit, windowMs);
}

export function rateLimitRequest(
  request: Request,
  scope: string,
  limit: number,
  windowMs: number,
): void {
  limiter.rateLimit(`${scope}:${clientIp(request.headers)}`, limit, windowMs);
}

export async function rateLimitServerAction(
  scope: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  const requestHeaders = await headers();
  limiter.rateLimit(`${scope}:${clientIp(requestHeaders)}`, limit, windowMs);
}
