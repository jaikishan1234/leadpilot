import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import {
  SESSION_COOKIE_NAME,
  createSessionPayload,
  signSessionToken,
  verifySessionToken,
  type SessionPayload,
} from "@/lib/auth/token.ts";
import { getAuthConfig, requireAuthConfig } from "@/lib/env.ts";

import { AppError } from "../errors.ts";

function sessionCookieOptions(ttlSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: ttlSeconds,
  };
}

/**
 * Read and verify the current session. Returns `null` when auth is not
 * configured or the cookie is missing/invalid/expired. Never throws for an
 * unauthenticated request.
 */
export async function getSession(): Promise<SessionPayload | null> {
  const config = getAuthConfig();
  if (!config) return null;

  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  return verifySessionToken(token, config.sessionSecret);
}

/** Issue a fresh signed session cookie. Requires configured auth. */
export async function createSession(): Promise<void> {
  const config = requireAuthConfig();
  const payload = createSessionPayload(config.ttlSeconds);
  const token = signSessionToken(payload, config.sessionSecret);

  (await cookies()).set(
    SESSION_COOKIE_NAME,
    token,
    sessionCookieOptions(config.ttlSeconds),
  );
}

/** Clear the session cookie. Safe to call without a valid session. */
export async function destroySession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE_NAME);
}

/**
 * Require a session in server actions and route handlers. Throws a 401
 * `AppError`; API routes convert it to JSON and server actions return an
 * `ActionResult` failure.
 */
export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession();
  if (!session) {
    throw new AppError("UNAUTHORIZED", "Authentication required.");
  }
  return session;
}

/**
 * Require a session in a page/layout. Redirects to the login page instead of
 * throwing so the browser gets a normal sign-in flow.
 */
export async function requirePageSession(): Promise<SessionPayload> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}
