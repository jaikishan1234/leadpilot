/**
 * Pure login-attempt orchestration.
 *
 * `loginAction` supplies the real rate limiter, configuration lookup, password
 * verifier, and session writer. Keeping the ordering here makes the security
 * properties testable without a Next.js request scope.
 */

export const LOGIN_RATE_LIMIT = 5;
export const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1_000;

export const LOGIN_INVALID_MESSAGE = "Invalid password.";
export const LOGIN_RATE_LIMITED_MESSAGE =
  "Too many attempts. Try again in a few minutes.";

const MAX_PASSWORD_LENGTH = 1_024;

export interface LoginAttemptDependencies {
  /** Throws when the client has exhausted its login attempts. */
  checkRateLimit: () => Promise<void>;
  /** Returns the configured password, or `null` when auth is not configured. */
  getExpectedPassword: () => string | null;
  /** Constant-time comparison of the provided and expected passwords. */
  verifyPassword: (provided: string, expected: string) => boolean;
  /** Persists the signed session cookie. */
  createSession: () => Promise<void>;
  /** Optional operator signal for a missing/weak auth configuration. */
  onMissingConfiguration?: () => void;
}

export type LoginAttemptResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Run one login attempt in the same order as the production action:
 * rate limit, configuration, password shape, password verification, session.
 *
 * Every credential failure returns the same generic message so the response
 * cannot distinguish a wrong password from missing configuration.
 */
export async function attemptLogin(
  rawPassword: unknown,
  dependencies: LoginAttemptDependencies,
): Promise<LoginAttemptResult> {
  try {
    await dependencies.checkRateLimit();
  } catch {
    // Fail closed if the limiter itself fails.
    return { ok: false, error: LOGIN_RATE_LIMITED_MESSAGE };
  }

  const expectedPassword = dependencies.getExpectedPassword();
  if (!expectedPassword) {
    dependencies.onMissingConfiguration?.();
    return { ok: false, error: LOGIN_INVALID_MESSAGE };
  }

  if (
    typeof rawPassword !== "string" ||
    rawPassword.length === 0 ||
    rawPassword.length > MAX_PASSWORD_LENGTH
  ) {
    return { ok: false, error: LOGIN_INVALID_MESSAGE };
  }

  if (!dependencies.verifyPassword(rawPassword, expectedPassword)) {
    return { ok: false, error: LOGIN_INVALID_MESSAGE };
  }

  await dependencies.createSession();
  return { ok: true };
}
