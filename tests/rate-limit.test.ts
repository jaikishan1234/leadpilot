import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LOGIN_RATE_LIMIT,
  LOGIN_RATE_WINDOW_MS,
} from "../src/lib/auth/login-attempt.ts";
import {
  clientIp,
  createRateLimiter,
  type RateLimitExceededDetails,
} from "../src/lib/rate-limit-core.ts";

class RateLimitedError extends Error {
  readonly code = "RATE_LIMITED";
  readonly details: RateLimitExceededDetails;

  constructor(details: RateLimitExceededDetails) {
    super("Too many requests. Try again shortly.");
    this.name = "RateLimitedError";
    this.details = details;
  }
}

function headerReader(values: Record<string, string>) {
  const entries = new Map(
    Object.entries(values).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return { get: (name: string) => entries.get(name.toLowerCase()) ?? null };
}

function loginKey(ip: string): string {
  return `auth:login:${clientIp(headerReader({ "x-forwarded-for": ip }))}`;
}

function createTestLimiter(now: () => number) {
  return createRateLimiter({
    now,
    createError: (details) => new RateLimitedError(details),
  });
}

function expectRateLimited(fn: () => void): void {
  assert.throws(
    fn,
    (error: unknown) =>
      error instanceof RateLimitedError && error.code === "RATE_LIMITED",
  );
}

describe("Login rate limiting", () => {
  it("keeps the documented five-attempts-per-fifteen-minutes policy", () => {
    assert.equal(LOGIN_RATE_LIMIT, 5);
    assert.equal(LOGIN_RATE_WINDOW_MS, 15 * 60 * 1_000);
  });

  it("allows the first five attempts from the same client IP", () => {
    const limiter = createTestLimiter(() => 1_000_000);
    const key = loginKey("203.0.113.7");

    for (let attempt = 1; attempt <= LOGIN_RATE_LIMIT; attempt += 1) {
      assert.doesNotThrow(() =>
        limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS),
      );
    }
  });

  it("rejects the sixth attempt within the window with RATE_LIMITED", () => {
    const limiter = createTestLimiter(() => 1_000_000);
    const key = loginKey("203.0.113.7");

    for (let attempt = 1; attempt <= LOGIN_RATE_LIMIT; attempt += 1) {
      limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS);
    }

    expectRateLimited(() =>
      limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS),
    );
  });

  it("reports the remaining window as retryAfterSeconds", () => {
    let now = 1_000_000;
    const limiter = createTestLimiter(() => now);
    const key = loginKey("203.0.113.7");

    for (let attempt = 1; attempt <= LOGIN_RATE_LIMIT; attempt += 1) {
      limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS);
    }

    now += 60_000;

    assert.throws(
      () => limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS),
      (error: unknown) =>
        error instanceof RateLimitedError &&
        error.details.retryAfterSeconds === 14 * 60,
    );
  });

  it("uses separate buckets for different client IPs", () => {
    const limiter = createTestLimiter(() => 1_000_000);
    const first = loginKey("203.0.113.7");
    const second = loginKey("198.51.100.9");

    for (let attempt = 1; attempt <= LOGIN_RATE_LIMIT; attempt += 1) {
      limiter.rateLimit(first, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS);
    }
    expectRateLimited(() =>
      limiter.rateLimit(first, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS),
    );

    assert.doesNotThrow(() =>
      limiter.rateLimit(second, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS),
    );
  });

  it("allows attempts again after the window resets", () => {
    let now = 1_000_000;
    const limiter = createTestLimiter(() => now);
    const key = loginKey("203.0.113.7");

    for (let attempt = 1; attempt <= LOGIN_RATE_LIMIT; attempt += 1) {
      limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS);
    }
    expectRateLimited(() =>
      limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS),
    );

    now += LOGIN_RATE_WINDOW_MS;

    assert.doesNotThrow(() =>
      limiter.rateLimit(key, LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS),
    );
  });
});

describe("Client IP extraction", () => {
  it("uses the first x-forwarded-for address", () => {
    assert.equal(
      clientIp(headerReader({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" })),
      "203.0.113.7",
    );
  });

  it("falls back to x-real-ip", () => {
    assert.equal(
      clientIp(headerReader({ "x-real-ip": "198.51.100.9" })),
      "198.51.100.9",
    );
  });

  it("falls back to a shared unknown key", () => {
    assert.equal(clientIp(headerReader({})), "unknown");
  });

  it("reads a real Headers object", () => {
    const request = new Request("https://app.example/api", {
      headers: { "x-forwarded-for": "203.0.113.7" },
    });

    assert.equal(clientIp(request.headers), "203.0.113.7");
  });
});
