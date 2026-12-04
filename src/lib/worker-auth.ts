import { timingSafeEqual } from "node:crypto";

import { getEnv, MIN_WORKER_SECRET_LENGTH } from "./env.ts";

/**
 * Assert that the request carries a valid worker bearer token.
 *
 * Throws a plain Error (not AppError) so this module can be imported without
 * `server-only` and used from both route handlers and tests.
 */
export function assertWorkerAuthorized(
  request: Request,
  secret: string,
): void {
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;

  // Constant-time comparison to avoid leaking the secret through timing.
  const providedBytes = Buffer.from(header, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  if (providedBytes.length !== expectedBytes.length) {
    throw new Error("Invalid worker credentials.");
  }
  if (!timingSafeEqual(providedBytes, expectedBytes)) {
    throw new Error("Invalid worker credentials.");
  }
}

/**
 * A worker secret is usable only when it is present and long enough to resist
 * guessing. Weak secrets must fail closed rather than silently authenticate.
 */
export function isValidWorkerSecret(
  value: string | null | undefined,
): value is string {
  return (
    typeof value === "string" && value.length >= MIN_WORKER_SECRET_LENGTH
  );
}

/**
 * Resolve the worker secret from the environment. Returns undefined when the
 * secret is missing or too weak, allowing callers to fail closed.
 */
export function resolveWorkerSecret(): string | undefined {
  const value = getEnv().WORKER_SECRET;
  return isValidWorkerSecret(value) ? value : undefined;
}
