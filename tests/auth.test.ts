import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_SESSION_TTL_SECONDS,
  MIN_ADMIN_PASSWORD_LENGTH,
  MIN_SESSION_SECRET_LENGTH,
  resolveAuthConfig,
} from "../src/lib/auth/config.ts";
import { decideRequestAccess } from "../src/lib/auth/guard.ts";
import { isPublicPath, safeNextPath } from "../src/lib/auth/routes.ts";
import {
  SESSION_SUBJECT,
  createSessionPayload,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "../src/lib/auth/token.ts";

const NOW_SECONDS = 1_700_000_000;
const VALID_PASSWORD = "correct horse battery staple";
const VALID_SECRET = "s".repeat(MIN_SESSION_SECRET_LENGTH);

function validConfig() {
  const config = resolveAuthConfig({
    ADMIN_PASSWORD: VALID_PASSWORD,
    SESSION_SECRET: VALID_SECRET,
  });
  assert.ok(config, "expected a valid auth config");
  return config;
}

function tokenFor(ttlSeconds: number, nowMs = NOW_SECONDS * 1_000): string {
  return signSessionToken(
    createSessionPayload(ttlSeconds, nowMs),
    VALID_SECRET,
  );
}

describe("Auth configuration", () => {
  it("is missing when no credentials are set", () => {
    assert.equal(resolveAuthConfig({}), null);
  });

  it("is missing when the password is too short", () => {
    assert.equal(
      resolveAuthConfig({
        ADMIN_PASSWORD: "x".repeat(MIN_ADMIN_PASSWORD_LENGTH - 1),
        SESSION_SECRET: VALID_SECRET,
      }),
      null,
    );
  });

  it("is missing when the session secret is too short", () => {
    assert.equal(
      resolveAuthConfig({
        ADMIN_PASSWORD: VALID_PASSWORD,
        SESSION_SECRET: "x".repeat(MIN_SESSION_SECRET_LENGTH - 1),
      }),
      null,
    );
  });

  it("uses the default session lifetime", () => {
    const config = validConfig();
    assert.equal(config.ttlSeconds, DEFAULT_SESSION_TTL_SECONDS);
  });

  it("honors a custom session lifetime", () => {
    const config = resolveAuthConfig({
      ADMIN_PASSWORD: VALID_PASSWORD,
      SESSION_SECRET: VALID_SECRET,
      SESSION_TTL_HOURS: 2,
    });
    assert.ok(config);
    assert.equal(config.ttlSeconds, 2 * 60 * 60);
  });

  it("rejects a non-positive session lifetime", () => {
    assert.equal(
      resolveAuthConfig({
        ADMIN_PASSWORD: VALID_PASSWORD,
        SESSION_SECRET: VALID_SECRET,
        SESSION_TTL_HOURS: 0,
      }),
      null,
    );
  });
});

describe("Password verification", () => {
  it("accepts the configured password", () => {
    assert.equal(verifyPassword(VALID_PASSWORD, VALID_PASSWORD), true);
  });

  it("rejects a wrong password", () => {
    assert.equal(verifyPassword("wrong password", VALID_PASSWORD), false);
  });

  it("rejects empty input", () => {
    assert.equal(verifyPassword("", VALID_PASSWORD), false);
  });

  it("does not throw for different-length inputs", () => {
    assert.equal(verifyPassword("short", "a much longer expected password"), false);
  });
});

describe("Session tokens", () => {
  it("round-trips a valid token", () => {
    const token = tokenFor(60);
    const payload = verifySessionToken(token, VALID_SECRET, NOW_SECONDS + 30);

    assert.ok(payload);
    assert.equal(payload.sub, SESSION_SUBJECT);
    assert.equal(payload.exp, NOW_SECONDS + 60);
  });

  it("rejects an expired token", () => {
    const token = tokenFor(60);
    assert.equal(
      verifySessionToken(token, VALID_SECRET, NOW_SECONDS + 60),
      null,
    );
  });

  it("rejects a token signed with a different secret", () => {
    const token = tokenFor(60);
    assert.equal(
      verifySessionToken(token, "z".repeat(MIN_SESSION_SECRET_LENGTH), NOW_SECONDS),
      null,
    );
  });

  it("rejects a tampered payload", () => {
    const token = tokenFor(60);
    const [body, signature] = token.split(".");
    const decoded = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const tamperedBody = Buffer.from(
      JSON.stringify({ ...decoded, exp: Number(decoded.exp) + 3_600 }),
      "utf8",
    ).toString("base64url");

    assert.equal(
      verifySessionToken(`${tamperedBody}.${signature}`, VALID_SECRET, NOW_SECONDS),
      null,
    );
  });

  it("rejects a tampered signature", () => {
    const token = tokenFor(60);
    const [body, signature] = token.split(".");
    const replacement = signature[0] === "A" ? "B" : "A";
    const tamperedSignature = replacement + signature.slice(1);

    assert.equal(
      verifySessionToken(`${body}.${tamperedSignature}`, VALID_SECRET, NOW_SECONDS),
      null,
    );
  });

  it("rejects malformed tokens", () => {
    for (const token of ["", "not-a-token", "a.b.c", ".signature", "body."]) {
      assert.equal(
        verifySessionToken(token, VALID_SECRET, NOW_SECONDS),
        null,
        `expected ${JSON.stringify(token)} to be rejected`,
      );
    }
  });

  it("rejects a token issued too far in the future", () => {
    const future = signSessionToken(
      {
        v: 1,
        sub: SESSION_SUBJECT,
        iat: NOW_SECONDS + 120,
        exp: NOW_SECONDS + 180,
      },
      VALID_SECRET,
    );

    assert.equal(
      verifySessionToken(future, VALID_SECRET, NOW_SECONDS),
      null,
    );
  });
});

describe("Request access decisions", () => {
  const config = validConfig();

  it("allows the login page without a session", () => {
    assert.deepEqual(
      decideRequestAccess({ pathname: "/login", config: null }),
      { type: "allow" },
    );
  });

  it("allows public assets without a session", () => {
    for (const pathname of ["/_next/static/chunk.js", "/next.svg", "/favicon.ico"]) {
      assert.deepEqual(
        decideRequestAccess({ pathname, config: null }),
        { type: "allow" },
        `expected ${pathname} to be public`,
      );
    }
  });

  it("allows the worker endpoint without a browser session", () => {
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/api/cron/qualification",
        config: null,
      }),
      { type: "allow" },
    );
  });

  it("redirects an unauthenticated page request to login", () => {
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/campaigns",
        search: "",
        config,
        nowSeconds: NOW_SECONDS,
      }),
      { type: "redirect", location: "/login?next=%2Fcampaigns" },
    );
  });

  it("preserves the query string in the login redirect", () => {
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/campaigns/abc/leads",
        search: "?page=2",
        config,
        nowSeconds: NOW_SECONDS,
      }),
      {
        type: "redirect",
        location: "/login?next=%2Fcampaigns%2Fabc%2Fleads%3Fpage%3D2",
      },
    );
  });

  it("returns unauthorized for an unauthenticated API request", () => {
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/api/campaigns/abc/leads",
        config,
        nowSeconds: NOW_SECONDS,
      }),
      { type: "unauthorized" },
    );
  });

  it("allows a valid session", () => {
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/campaigns",
        token: tokenFor(60),
        config,
        nowSeconds: NOW_SECONDS + 30,
      }),
      { type: "allow" },
    );
  });

  it("rejects an expired session", () => {
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/api/campaigns/abc/leads",
        token: tokenFor(60),
        config,
        nowSeconds: NOW_SECONDS + 60,
      }),
      { type: "unauthorized" },
    );
  });

  it("fails closed when auth is not configured", () => {
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/campaigns",
        config: null,
        nowSeconds: NOW_SECONDS,
      }),
      { type: "redirect", location: "/login?next=%2Fcampaigns" },
    );
    assert.deepEqual(
      decideRequestAccess({
        pathname: "/api/campaigns/abc",
        config: null,
        nowSeconds: NOW_SECONDS,
      }),
      { type: "unauthorized" },
    );
  });
});

describe("Path helpers", () => {
  it("recognizes public and protected paths", () => {
    assert.equal(isPublicPath("/login"), true);
    assert.equal(isPublicPath("/api/cron/qualification"), true);
    assert.equal(isPublicPath("/api/campaigns/abc"), false);
    assert.equal(isPublicPath("/campaigns"), false);
    assert.equal(isPublicPath("/settings"), false);
  });

  it("accepts only safe post-login redirect targets", () => {
    assert.equal(safeNextPath(null), "/campaigns");
    assert.equal(safeNextPath(""), "/campaigns");
    assert.equal(safeNextPath("https://evil.example"), "/campaigns");
    assert.equal(safeNextPath("//evil.example"), "/campaigns");
    assert.equal(safeNextPath("/\\evil.example"), "/campaigns");
    assert.equal(safeNextPath("/login"), "/campaigns");
    assert.equal(safeNextPath("/campaigns/abc?page=2"), "/campaigns/abc?page=2");
  });
});
