"use server";

import { redirect } from "next/navigation";

import {
  LOGIN_RATE_LIMIT,
  LOGIN_RATE_WINDOW_MS,
  attemptLogin,
} from "@/lib/auth/login-attempt.ts";
import { safeNextPath } from "@/lib/auth/routes.ts";
import { verifyPassword } from "@/lib/auth/token.ts";
import { getAuthConfig } from "@/lib/env.ts";
import { createSession, destroySession } from "@/server/auth/session.ts";
import { rateLimitServerAction } from "@/server/security/rate-limit.ts";

export interface LoginState {
  error: string | null;
}

/**
 * Verify the administrator password and issue a signed session cookie.
 *
 * The ordering and failure messages live in `attemptLogin` so they can be
 * tested without a Next.js request scope.
 */
export async function loginAction(
  _previousState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const rawNext = formData.get("next");
  const next = safeNextPath(typeof rawNext === "string" ? rawNext : null);

  const result = await attemptLogin(formData.get("password"), {
    checkRateLimit: () =>
      rateLimitServerAction(
        "auth:login",
        LOGIN_RATE_LIMIT,
        LOGIN_RATE_WINDOW_MS,
      ),
    getExpectedPassword: () => getAuthConfig()?.password ?? null,
    verifyPassword,
    createSession,
    onMissingConfiguration: () => {
      // Do not include secret values in logs. This is an operator signal only.
      console.error(
        "Authentication is not configured. Set ADMIN_PASSWORD and SESSION_SECRET.",
      );
    },
  });

  if (!result.ok) {
    return { error: result.error };
  }

  redirect(next);
}

/** Clear the session cookie and return to the login page. */
export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}
