import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Stateless single-owner session tokens.
 *
 * Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)).
 * The token contains no secrets, only the subject and timestamps. Integrity is
 * provided by the HMAC; the session signing secret must never reach the client.
 */

export const SESSION_COOKIE_NAME = "leadpilot_session";
export const SESSION_SUBJECT = "owner";

const TOKEN_VERSION = 1;
const MAX_TOKEN_LENGTH = 4_096;
const CLOCK_SKEW_SECONDS = 60;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface SessionPayload {
  v: number;
  sub: string;
  iat: number;
  exp: number;
}

/** Build a fresh payload. `nowMs` is injectable for deterministic tests. */
export function createSessionPayload(
  ttlSeconds: number,
  nowMs: number = Date.now(),
): SessionPayload {
  const iat = Math.floor(nowMs / 1_000);
  return {
    v: TOKEN_VERSION,
    sub: SESSION_SUBJECT,
    iat,
    exp: iat + ttlSeconds,
  };
}

/** Constant-time password comparison that does not depend on input length. */
export function verifyPassword(provided: string, expected: string): boolean {
  if (typeof provided !== "string" || typeof expected !== "string") {
    return false;
  }

  const providedHash = createHash("sha256")
    .update(provided, "utf8")
    .digest();
  const expectedHash = createHash("sha256")
    .update(expected, "utf8")
    .digest();

  return timingSafeEqual(providedHash, expectedHash);
}

/** Sign a session payload with the server-only session secret. */
export function signSessionToken(
  payload: SessionPayload,
  secret: string,
): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", secret)
    .update(body, "utf8")
    .digest("base64url");

  return `${body}.${signature}`;
}

/**
 * Verify a session token. Returns the payload only when the signature is valid,
 * the token is unexpired, and the payload has the expected shape.
 */
export function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1_000),
): SessionPayload | null {
  if (typeof token !== "string" || token.length === 0) return null;
  if (token.length > MAX_TOKEN_LENGTH) return null;

  const separator = token.indexOf(".");
  if (separator <= 0 || separator === token.length - 1) return null;
  if (token.indexOf(".", separator + 1) !== -1) return null;

  const body = token.slice(0, separator);
  const signature = token.slice(separator + 1);

  if (!BASE64URL_PATTERN.test(body)) return null;
  if (!BASE64URL_PATTERN.test(signature)) return null;

  const expected = createHmac("sha256", secret)
    .update(body, "utf8")
    .digest();
  const provided = Buffer.from(signature, "base64url");

  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(provided, expected)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!isSessionPayload(parsed)) return null;
  if (parsed.exp <= nowSeconds) return null;
  if (parsed.iat > nowSeconds + CLOCK_SKEW_SECONDS) return null;

  return parsed;
}

function isSessionPayload(value: unknown): value is SessionPayload {
  if (typeof value !== "object" || value === null) return false;

  const payload = value as Record<string, unknown>;
  return (
    payload.v === TOKEN_VERSION &&
    payload.sub === SESSION_SUBJECT &&
    typeof payload.iat === "number" &&
    Number.isInteger(payload.iat) &&
    payload.iat >= 0 &&
    typeof payload.exp === "number" &&
    Number.isInteger(payload.exp) &&
    payload.exp > payload.iat
  );
}
