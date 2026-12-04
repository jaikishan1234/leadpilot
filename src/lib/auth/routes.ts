/** Path classification shared by the proxy and the tests. */

export const LOGIN_PATH = "/login";
export const DEFAULT_AUTHENTICATED_PATH = "/campaigns";

const PUBLIC_FILE_PATHS = new Set([
  "/favicon.ico",
  "/robots.txt",
  "/sitemap.xml",
]);

const PUBLIC_PATH_PREFIXES = [
  "/_next/static",
  "/_next/image",
  // The worker authenticates independently with WORKER_SECRET. It must never
  // be blocked by the browser-session gate.
  "/api/cron/qualification",
] as const;

/**
 * True for paths that do not require a browser session: the login page,
 * framework assets, public files, and the independently-authenticated worker.
 */
export function isPublicPath(pathname: string): boolean {
  if (pathname === LOGIN_PATH || pathname.startsWith(`${LOGIN_PATH}/`)) {
    return true;
  }

  if (PUBLIC_FILE_PATHS.has(pathname)) return true;

  if (
    PUBLIC_PATH_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )
  ) {
    return true;
  }

  // Public files such as /next.svg, /globe.svg, or a future /logo.png.
  if (/\.[a-zA-Z0-9]+$/.test(pathname)) return true;

  return false;
}

export function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

/**
 * Only allow same-origin relative paths in the `next` parameter. This prevents
 * open redirects after login.
 */
export function safeNextPath(value: string | null | undefined): string {
  if (!value) return DEFAULT_AUTHENTICATED_PATH;
  if (value.length > 2_048) return DEFAULT_AUTHENTICATED_PATH;

  if (!value.startsWith("/")) return DEFAULT_AUTHENTICATED_PATH;
  if (value.startsWith("//")) return DEFAULT_AUTHENTICATED_PATH;
  if (value.includes("\\")) return DEFAULT_AUTHENTICATED_PATH;
  if (/[\u0000-\u001f\u007f]/.test(value)) return DEFAULT_AUTHENTICATED_PATH;

  if (value === LOGIN_PATH || value.startsWith(`${LOGIN_PATH}?`)) {
    return DEFAULT_AUTHENTICATED_PATH;
  }

  return value;
}
