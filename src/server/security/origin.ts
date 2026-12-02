import "server-only";

import { getEnv } from "@/lib/env";

import { AppError } from "../errors";

/**
 * Best-effort CSRF/origin protection for route handlers.
 *
 * This rejects cross-site browser requests. It is not authentication: a direct
 * request from someone who knows a campaign ID can still set a matching Origin.
 */
export function assertTrustedOrigin(request: Request): void {
  const origin = request.headers.get("origin");

  if (!origin) {
    throw new AppError(
      "FORBIDDEN",
      "Missing Origin header. Requests must come from the app.",
    );
  }

  const allowedOrigins = new Set<string>();

  try {
    allowedOrigins.add(new URL(request.url).origin);
  } catch {
    // Ignore malformed request URLs; APP_BASE_URL may still be valid.
  }

  try {
    allowedOrigins.add(new URL(getEnv().APP_BASE_URL).origin);
  } catch {
    // Ignore a malformed APP_BASE_URL; same-origin requests still work.
  }

  if (!allowedOrigins.has(origin)) {
    throw new AppError("FORBIDDEN", "Request origin is not allowed.");
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    throw new AppError("FORBIDDEN", "Cross-site requests are not allowed.");
  }
}
