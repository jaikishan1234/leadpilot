/**
 * Single-owner authentication configuration.
 *
 * This module intentionally has no Next.js or Node-only imports so it can be
 * unit tested without a running server. `resolveAuthConfig` returns `null`
 * for missing or weak configuration; callers must fail closed in that case.
 */

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MIN_SESSION_SECRET_LENGTH = 32;
export const DEFAULT_SESSION_TTL_SECONDS = 12 * 60 * 60;

export interface AuthConfig {
  password: string;
  sessionSecret: string;
  ttlSeconds: number;
}

export interface AuthConfigSource {
  ADMIN_PASSWORD?: string | undefined;
  SESSION_SECRET?: string | undefined;
  SESSION_TTL_HOURS?: number | undefined;
}

/**
 * Resolve a usable auth configuration, or `null` when it is missing or too
 * weak. Returning `null` instead of throwing lets the proxy and pages fail
 * closed while the login page explains the problem without leaking secrets.
 */
export function resolveAuthConfig(
  source: AuthConfigSource,
): AuthConfig | null {
  const password = source.ADMIN_PASSWORD;
  const sessionSecret = source.SESSION_SECRET;

  if (!password || password.length < MIN_ADMIN_PASSWORD_LENGTH) return null;
  if (!sessionSecret || sessionSecret.length < MIN_SESSION_SECRET_LENGTH) {
    return null;
  }

  const ttlHours =
    source.SESSION_TTL_HOURS ?? DEFAULT_SESSION_TTL_SECONDS / 60 / 60;
  const ttlSeconds = Math.floor(ttlHours * 60 * 60);

  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return null;

  return { password, sessionSecret, ttlSeconds };
}
