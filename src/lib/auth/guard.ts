import type { AuthConfig } from "./config.ts";
import { isApiPath, isPublicPath, LOGIN_PATH } from "./routes.ts";
import { verifySessionToken } from "./token.ts";

export type AccessDecision =
  | { type: "allow" }
  | { type: "unauthorized" }
  | { type: "redirect"; location: string };

export interface AccessInput {
  pathname: string;
  search?: string;
  token?: string | null;
  config: AuthConfig | null;
  /** Injectable clock for deterministic tests. */
  nowSeconds?: number;
}

/**
 * Decide whether a request may proceed. This is the pure core of `src/proxy.ts`
 * so the redirect/401 behavior can be unit tested without a Next.js server.
 *
 * Unauthenticated API requests get a JSON-friendly `unauthorized` decision (the
 * proxy turns that into a 401). Page requests get a login redirect instead of
 * an HTML login page returned from an API call.
 */
export function decideRequestAccess(input: AccessInput): AccessDecision {
  const { pathname, search = "", token, config, nowSeconds } = input;

  if (isPublicPath(pathname)) return { type: "allow" };

  if (config && token) {
    const session = verifySessionToken(
      token,
      config.sessionSecret,
      nowSeconds,
    );
    if (session) return { type: "allow" };
  }

  if (isApiPath(pathname)) return { type: "unauthorized" };

  const next =
    pathname === "/"
      ? ""
      : `?next=${encodeURIComponent(`${pathname}${search}`)}`;

  return { type: "redirect", location: `${LOGIN_PATH}${next}` };
}
