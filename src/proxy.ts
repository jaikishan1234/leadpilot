import { NextResponse, type NextRequest } from "next/server";

import { decideRequestAccess } from "@/lib/auth/guard.ts";
import { SESSION_COOKIE_NAME } from "@/lib/auth/token.ts";
import { getAuthConfig } from "@/lib/env.ts";

/**
 * Next.js 16 Proxy (formerly Middleware). This is an optimistic gate only:
 * every page, server action, and API route also performs its own session check
 * close to the data.
 */
export function proxy(request: NextRequest): NextResponse {
  const decision = decideRequestAccess({
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    token: request.cookies.get(SESSION_COOKIE_NAME)?.value,
    config: getAuthConfig(),
  });

  if (decision.type === "allow") {
    return NextResponse.next();
  }

  if (decision.type === "unauthorized") {
    return NextResponse.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required.",
          details: null,
        },
      },
      {
        status: 401,
        headers: { "cache-control": "no-store" },
      },
    );
  }

  return NextResponse.redirect(new URL(decision.location, request.url));
}

export const config = {
  matcher: [
    // Run on everything except framework assets, the login page, and the
    // independently-authenticated worker endpoint. Public files are allowed by
    // `isPublicPath` so they still reach the app without a session.
    "/((?!_next/static|_next/image|login|api/cron/qualification).*)",
  ],
};
